import { moscowDateSql } from '../src/domain/moscow.js';
// Read-only checks against a running local service and its existing database.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const base = 'http://127.0.0.1:3100';
const db = new DatabaseSync(fileURLToPath(new URL('../data/erp.db', import.meta.url)), { readOnly: true });
const get = async path => {
  const response = await fetch(base + path, { signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200, path);
  return response.json();
};
try {
  const start = '2026-10-16';
  const end = '2026-10-18';
  const dashboard = await get(`/api/dashboard?start=${start}&end=${end}`);
  assert.equal(dashboard.trend.length, 3);
  assert.deepEqual(dashboard.trend.map(row => row.date), ['2026-10-16', '2026-10-17', '2026-10-18']);
  for (const platform of ['wb', 'ozon']) {
    const orders = db.prepare(`SELECT COUNT(DISTINCT order_id) count FROM erp_orders
      WHERE platform=? AND ${moscowDateSql('created_at')} BETWEEN ? AND ?`).get(platform, start, end).count;
    assert.equal(dashboard.trend.reduce((sum, row) => sum + row[`${platform}_order_count`], 0), orders);
    const items = db.prepare(`SELECT products_json FROM erp_orders
      WHERE platform=? AND ${moscowDateSql('created_at')} BETWEEN ? AND ?`).all(platform, start, end);
    const orderedUnits = items.reduce((count, row) => count + JSON.parse(row.products_json)
      .reduce((sum, product) => sum + Number(product.quantity ?? 1), 0), 0);
    assert.equal(dashboard.trend.reduce((sum, row) => sum + row[`${platform}_order_units`], 0), orderedUnits);
    const expectedAmount = db.prepare(`SELECT SUM(source_amount) amount FROM erp_orders
      WHERE platform=? AND ${moscowDateSql('created_at')} BETWEEN ? AND ?`).get(platform, start, end).amount;
    const amounts = dashboard.trend.flatMap(row => row[`${platform}_order_currencies`]);
    const totalAmount = amounts.length ? amounts.reduce((sum, row) => sum + row.amount, 0) : null;
    assert.ok(expectedAmount == null ? totalAmount == null : Math.abs(totalAmount - expectedAmount) < .0001);
    const orderPage = await get(`/api/orders?platform=${platform}&pageSize=6`);
    assert.deepEqual(dashboard.recentOrders.filter(row => row.platform === platform).map(row => row.order_id), orderPage.rows.map(row => row.order_id));
    const stocks = await get(`/api/stocks?platform=${platform}`);
    const lowCount = stocks.rows.filter(row => row.stock_reported && row.total_qty < dashboard.threshold).length;
    assert.equal(dashboard.lowStockCounts.find(row => row.platform === platform)?.count || 0, lowCount);
  }
  const repair = JSON.parse(db.prepare("SELECT v FROM kv WHERE k='wb_records_mapping_v2'").get().v);
  assert.equal(repair.skipped, 0);
  assert.equal(db.prepare("SELECT COUNT(*) missing FROM sales WHERE platform='wb' AND json_extract(raw_json,'$.nmId') IS NOT NULL AND nm_id IS NULL").get().missing, 0);
  const corrected = db.prepare("SELECT SUM(source_amount) amount,SUM(COALESCE(json_extract(raw_json,'$.priceWithDisc'),json_extract(raw_json,'$.totalPrice'))) expected FROM orders WHERE platform='wb'").get();
  assert.ok(Math.abs(corrected.amount - corrected.expected) < .0001);
  const finance = await get('/api/finance?start=2026-09-23&end=2026-10-22');
  assert.ok(finance.total > 0);
  assert.ok(finance.coverage.completedAt);
  assert.ok(finance.rows.every(row => typeof row.report_id === 'string' && typeof row.row_id === 'string'));
  const ledger = db.prepare("SELECT COUNT(*) rows,COUNT(DISTINCT txn_id) distinct_rows FROM finance WHERE platform='wb' AND type='wb_settlement_detail'").get();
  assert.equal(ledger.rows, ledger.distinct_rows);
  for (const query of ['start=2026-10-18&end=2026-10-16', 'end=invalid', 'start=2026-01-01&end=2026-10-21']) {
    const response = await fetch(`${base}/api/dashboard?${query}`, { signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 400);
    assert.ok((await response.json()).error);
  }
  for (const path of ['/api/health', '/api/products', '/api/stocks', '/api/orders/kanban', '/api/settings', '/api/finance']) await get(path);
  const page = await fetch(base, { signal: AbortSignal.timeout(5000) });
  const html = await page.text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^\"]+)"/g)].map(match => match[1]);
  assert.ok(assets.length >= 2);
  for (const path of assets) assert.equal((await fetch(base + path)).status, 200);
  console.log('PASS: date boundaries, orders and original-currency amounts, corrected WB cache, nonduplicate finance with exact IDs, per-platform recent orders, full stock alerts, endpoints and built assets.');
} finally {
  db.close();
}
