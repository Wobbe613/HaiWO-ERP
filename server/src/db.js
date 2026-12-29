import { installWbCosts } from './domain/wb-gross-profit.js';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { canonicalProductKey, canonicalWarehouseKey } from './domain/normalization.js';
import { repairWbCache } from './domain/wb-cache-repair.js';
import { installWbLiveOrders } from './domain/wb-live-orders.js';
import { installPurchaseLedger } from './domain/purchase-ledger.js';
import { installOzonWorkspace } from './domain/ozon-workspace.js';
import { installMonthlyFinance } from './domain/monthly-finance.js';

fs.mkdirSync(config.dataDir, { recursive: true });
export const db = new DatabaseSync(path.join(config.dataDir, 'erp.db'));
installOzonWorkspace(db);

db.exec(`
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,              -- 'wb' | 'ozon'
  order_id TEXT NOT NULL,              -- 平台唯一单号（WB: odid；Ozon: posting_number）
  posting_number TEXT,
  status TEXT,
  fulfillment TEXT,                    -- 'fbo' | 'fbs'
  warehouse TEXT,
  created_at TEXT,                     -- 平台侧下单时间(UTC ISO)
  shipped_at TEXT,
  delivered_at TEXT,
  canceled_at TEXT,
  price REAL,
  currency TEXT,
  source_amount REAL,
  source_currency TEXT,
  reporting_amount REAL,
  reporting_currency TEXT,
  rate_id INTEGER,
  conversion_policy TEXT,
  products_json TEXT,                  -- 商品行数组
  raw_json TEXT,
  updated_at TEXT,
  UNIQUE(platform, order_id)
);

CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  sale_id TEXT NOT NULL,               -- WB: saleID；Ozon: posting+sku 组合
  order_id TEXT,
  nm_id TEXT, sku TEXT, offer_id TEXT,
  name TEXT, brand TEXT, subject TEXT, size TEXT,
  price REAL, finished_price REAL,
  currency TEXT,
  source_amount REAL,
  source_currency TEXT,
  reporting_amount REAL,
  reporting_currency TEXT,
  rate_id INTEGER,
  conversion_policy TEXT,
  qty INTEGER,
  is_return INTEGER,
  is_cancel INTEGER DEFAULT 0,
  warehouse TEXT,
  date TEXT,
  raw_json TEXT,
  updated_at TEXT,
  UNIQUE(platform, sale_id)
);

CREATE TABLE IF NOT EXISTS stocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  stock_key TEXT NOT NULL UNIQUE,       -- platform|product|warehouse
  nm_id TEXT, sku TEXT, offer_id TEXT,
  warehouse_id TEXT,
  warehouse_type TEXT,
  name TEXT, brand TEXT, subject TEXT,
  warehouse TEXT,
  qty_full INTEGER,
  qty_available INTEGER,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS finance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  txn_id TEXT NOT NULL,
  date TEXT,
  type TEXT,
  amount REAL,
  comment TEXT,
  raw_json TEXT,
  UNIQUE(platform, txn_id)
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT, job TEXT,
  started_at TEXT, finished_at TEXT,
  ok INTEGER, records INTEGER, error TEXT
);

CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);

-- ERP 主数据与本地运营单据。平台缓存表保持向后兼容，以下表只增加本地业务能力。
CREATE TABLE IF NOT EXISTS stores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  external_id TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  external_id TEXT NOT NULL,
  offer_id TEXT,
  title TEXT,
  brand TEXT,
  category TEXT,
  image_url TEXT,
  status TEXT DEFAULT 'observed',
  raw_json TEXT,
  cost_price REAL DEFAULT 0,
  min_price REAL,
  updated_at TEXT NOT NULL,
  UNIQUE(platform, external_id)
);

CREATE TABLE IF NOT EXISTS product_variants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER,
  platform TEXT NOT NULL,
  sku TEXT NOT NULL,
  barcode TEXT,
  size TEXT,
  color TEXT,
  cost_price REAL DEFAULT 0,
  sale_price REAL,
  min_price REAL,
  updated_at TEXT NOT NULL,
  UNIQUE(platform, sku)
);

CREATE TABLE IF NOT EXISTS price_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  sku TEXT NOT NULL,
  price REAL,
  discount REAL DEFAULT 0,
  starts_at TEXT,
  ends_at TEXT,
  status TEXT DEFAULT 'draft',
  last_result TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE(platform, sku)
);

CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  contact TEXT,
  phone TEXT,
  note TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  po_number TEXT NOT NULL UNIQUE,
  supplier_id INTEGER,
  status TEXT NOT NULL DEFAULT 'draft',
  expected_at TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchase_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_order_id INTEGER NOT NULL,
  platform TEXT,
  sku TEXT,
  name TEXT,
  qty REAL NOT NULL DEFAULT 0,
  received_qty REAL NOT NULL DEFAULT 0,
  unit_cost REAL NOT NULL DEFAULT 0,
  UNIQUE(purchase_order_id, platform, sku)
);

CREATE TABLE IF NOT EXISTS returns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  return_id TEXT NOT NULL,
  order_id TEXT,
  sku TEXT,
  status TEXT,
  reason TEXT,
  amount REAL DEFAULT 0,
  returned_at TEXT,
  raw_json TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE(platform, return_id)
);

CREATE TABLE IF NOT EXISTS inventory_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT,
  sku TEXT,
  warehouse TEXT,
  movement_type TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 0,
  source_type TEXT,
  source_id TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS costs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT,
  sku TEXT,
  category TEXT NOT NULL,
  amount REAL NOT NULL DEFAULT 0,
  date TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning',
  title TEXT NOT NULL,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  source_key TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  detail_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(platform, created_at);
CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(platform, date);
CREATE INDEX IF NOT EXISTS idx_stocks_lookup ON stocks(platform, nm_id, sku);
CREATE INDEX IF NOT EXISTS idx_products_lookup ON products(platform, external_id, offer_id);
CREATE INDEX IF NOT EXISTS idx_variants_sku ON product_variants(platform, sku);
CREATE INDEX IF NOT EXISTS idx_returns_order ON returns(platform, order_id);
CREATE INDEX IF NOT EXISTS idx_costs_date ON costs(platform, date);
CREATE TABLE IF NOT EXISTS money_rates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  base_currency TEXT NOT NULL,
  quote_currency TEXT NOT NULL,
  unit INTEGER NOT NULL DEFAULT 1,
  spot_buy REAL,
  cash_buy REAL,
  spot_sell REAL,
  cash_sell REAL,
  conversion_rate REAL,
  published_at TEXT,
  fetched_at TEXT NOT NULL,
  source_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'fresh',
  parser_version TEXT,
  content_hash TEXT,
  UNIQUE(provider, base_currency, quote_currency, published_at)
);

CREATE TABLE IF NOT EXISTS sync_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  job TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  window_from TEXT,
  window_to TEXT,
  status TEXT NOT NULL,
  records INTEGER NOT NULL DEFAULT 0,
  error TEXT
);

CREATE TABLE IF NOT EXISTS reconciliation_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,
  detail_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_rates_lookup ON money_rates(provider, base_currency, quote_currency, fetched_at);
CREATE INDEX IF NOT EXISTS idx_batches_job ON sync_batches(platform, job, started_at);

`);

function addColumn(table, column, definition) {
  try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`); } catch (error) {
    if (!/duplicate column name/i.test(error.message || '')) throw error;
  }
}

for (const [table, column, definition] of [
  ['orders', 'source_amount', 'REAL'], ['orders', 'source_currency', 'TEXT'],
  ['orders', 'reporting_amount', 'REAL'], ['orders', 'reporting_currency', 'TEXT'],
  ['orders', 'rate_id', 'INTEGER'], ['orders', 'conversion_policy', 'TEXT'],
  ['sales', 'currency', 'TEXT'], ['sales', 'source_amount', 'REAL'],
  ['sales', 'source_currency', 'TEXT'], ['sales', 'reporting_amount', 'REAL'],
  ['sales', 'reporting_currency', 'TEXT'], ['sales', 'rate_id', 'INTEGER'],
  ['sales', 'conversion_policy', 'TEXT'], ['sales', 'is_cancel', 'INTEGER DEFAULT 0'],
  ['sales', 'raw_json', 'TEXT'], ['sales', 'source_order_id', 'TEXT'], ['sales', 'source_posting_number', 'TEXT'],
  ['stocks', 'warehouse_id', 'TEXT'], ['stocks', 'warehouse_type', 'TEXT'],
]) addColumn(table, column, definition);
db.exec(`CREATE TEMP VIEW platform_stocks AS SELECT * FROM stocks
  WHERE (platform='wb' AND warehouse_type='wb_warehouse')
     OR (platform='ozon' AND warehouse_type='ozon_fbo')`);
installPurchaseLedger(db);
installMonthlyFinance(db);
installWbCosts(db);
const now = () => new Date().toISOString();

function backfillLegacyMoney() {
  const updateOrder = db.prepare(`UPDATE orders SET price=?, currency=?, source_amount=?, source_currency=?
    WHERE id=? AND (price IS NULL OR price=0 OR currency IS NULL OR source_amount IS NULL)`);
  for (const row of db.prepare(`SELECT id, platform, price, currency, raw_json, products_json FROM orders`).all()) {
    let raw = null; let products = [];
    try { raw = row.raw_json ? JSON.parse(row.raw_json) : null; } catch {}
    try { products = row.products_json ? JSON.parse(row.products_json) : []; } catch {}
    if (row.platform === 'wb') continue;
    if (row.platform === 'ozon') {
      const lines = Array.isArray(products) ? products : [];
      const amount = lines.reduce((sum, line) => {
        const lineValue = line.line_total ?? (Number(line.price?.amount ?? line.price) * Number(line.quantity || 1));
        return sum + (Number.isFinite(Number(lineValue)) ? Number(lineValue) : 0);
      }, 0);
      const currency = lines.find(line => line.currency)?.currency || 'RUB';
      if (amount > 0) updateOrder.run(amount, currency, amount, currency, row.id);
    }
  }
  const updateSale = db.prepare(`UPDATE sales SET price=?, finished_price=?, currency=?, source_amount=?, source_currency=?, is_cancel=? WHERE id=?`);
  for (const row of db.prepare(`SELECT id, platform, order_id, sku, price, finished_price, currency, source_amount, source_currency FROM sales`).all()) {
    if (row.platform === 'wb') continue;
    let amount = row.source_amount ?? row.finished_price ?? row.price;
    let currency = row.source_currency || row.currency;
    let cancelled = 0;
    const order = db.prepare(`SELECT status, canceled_at, products_json FROM orders WHERE platform=? AND order_id=?`).get(row.platform, row.order_id);
    if (order && (order.canceled_at || /cancel|return|reject/i.test(String(order.status || '')))) cancelled = 1;
    if (row.platform === 'wb') currency = currency || 'RUB';
    if (row.platform === 'ozon' && order?.products_json) {
      try {
        const line = (JSON.parse(order.products_json) || []).find(x => String(x.sku ?? '') === String(row.sku ?? ''));
        if (line) {
          const qty = Number(line.quantity || 1);
          amount = Number(line.line_total ?? (Number(line.price?.amount ?? line.price) * qty));
          currency = line.currency || currency || 'RUB';
        }
      } catch {}
    }
    if (!currency) currency = row.platform === 'ozon' ? 'RUB' : 'RUB';
    if (amount != null || row.currency == null || cancelled) {
      const lineAmount = Number.isFinite(Number(amount)) ? Number(amount) : null;
      updateSale.run(lineAmount, lineAmount, currency, lineAmount, currency, cancelled, row.id);
    }
  }
}

backfillLegacyMoney();
repairWbCache(db);
installWbLiveOrders(db);

export function upsertOrder(o) {
  db.prepare(`
    INSERT INTO orders (platform, order_id, posting_number, status, fulfillment, warehouse,
      created_at, shipped_at, delivered_at, canceled_at, price, currency, source_amount,
      source_currency, reporting_amount, reporting_currency, rate_id, conversion_policy,
      products_json, raw_json, updated_at)
    VALUES (@platform, @order_id, @posting_number, @status, @fulfillment, @warehouse,
      @created_at, @shipped_at, @delivered_at, @canceled_at, @price, @currency, @source_amount,
      @source_currency, @reporting_amount, @reporting_currency, @rate_id, @conversion_policy,
      @products_json, @raw_json, @updated_at)
    ON CONFLICT(platform, order_id) DO UPDATE SET
      posting_number=COALESCE(excluded.posting_number, posting_number), status=excluded.status,
      fulfillment=COALESCE(excluded.fulfillment, fulfillment), warehouse=COALESCE(excluded.warehouse, warehouse),
      created_at=COALESCE(excluded.created_at, created_at), shipped_at=excluded.shipped_at,
      delivered_at=excluded.delivered_at, canceled_at=excluded.canceled_at, price=excluded.price,
      currency=COALESCE(excluded.currency, currency), source_amount=excluded.source_amount,
      source_currency=COALESCE(excluded.source_currency, source_currency),
      reporting_amount=excluded.reporting_amount, reporting_currency=COALESCE(excluded.reporting_currency, reporting_currency),
      rate_id=excluded.rate_id, conversion_policy=excluded.conversion_policy,
      products_json=excluded.products_json, raw_json=excluded.raw_json, updated_at=excluded.updated_at
  `).run({
    source_amount: o.source_amount ?? o.price ?? null,
    source_currency: o.source_currency ?? o.currency ?? null,
    reporting_amount: o.reporting_amount ?? null,
    reporting_currency: o.reporting_currency ?? null,
    rate_id: o.rate_id ?? null,
    conversion_policy: o.conversion_policy ?? null,
    ...o,
    updated_at: now(),
  });
}

export function upsertSale(s) {
  db.prepare(`
    INSERT INTO sales (platform, sale_id, order_id, source_order_id, source_posting_number, nm_id, sku, offer_id, name, brand, subject, size,
      price, finished_price, currency, source_amount, source_currency, reporting_amount,
      reporting_currency, rate_id, conversion_policy, qty, is_return, is_cancel, warehouse, date, raw_json, updated_at)
    VALUES (@platform, @sale_id, @order_id, @source_order_id, @source_posting_number, @nm_id, @sku, @offer_id, @name, @brand, @subject, @size,
      @price, @finished_price, @currency, @source_amount, @source_currency, @reporting_amount,
      @reporting_currency, @rate_id, @conversion_policy, @qty, @is_return, @is_cancel, @warehouse, @date, @raw_json, @updated_at)
    ON CONFLICT(platform, sale_id) DO UPDATE SET
      order_id=COALESCE(excluded.order_id, order_id), source_order_id=COALESCE(excluded.source_order_id, source_order_id),
      source_posting_number=COALESCE(excluded.source_posting_number, source_posting_number), nm_id=COALESCE(excluded.nm_id, nm_id),
      sku=COALESCE(excluded.sku, sku), offer_id=COALESCE(excluded.offer_id, offer_id),
      name=COALESCE(excluded.name, name), brand=COALESCE(excluded.brand, brand), subject=COALESCE(excluded.subject, subject),
      size=COALESCE(excluded.size, size), price=excluded.price, finished_price=excluded.finished_price,
      currency=COALESCE(excluded.currency, currency), source_amount=excluded.source_amount,
      source_currency=COALESCE(excluded.source_currency, source_currency), reporting_amount=excluded.reporting_amount,
      reporting_currency=COALESCE(excluded.reporting_currency, reporting_currency), rate_id=excluded.rate_id,
      conversion_policy=excluded.conversion_policy, qty=excluded.qty, is_return=excluded.is_return,
      is_cancel=excluded.is_cancel, warehouse=COALESCE(excluded.warehouse, warehouse), date=excluded.date,
      raw_json=COALESCE(excluded.raw_json, raw_json), updated_at=excluded.updated_at
  `).run({
    source_order_id: s.source_order_id ?? null,
    source_posting_number: s.source_posting_number ?? null,
    raw_json: s.raw_json ?? null,
    source_amount: s.source_amount ?? s.finished_price ?? s.price ?? null,
    source_currency: s.source_currency ?? s.currency ?? null,
    reporting_amount: s.reporting_amount ?? null,
    reporting_currency: s.reporting_currency ?? null,
    rate_id: s.rate_id ?? null,
    conversion_policy: s.conversion_policy ?? null,
    is_cancel: s.is_cancel ?? 0,
    ...s,
    updated_at: now(),
  });
}

export function upsertStock(s) {
  const productKey = canonicalProductKey(s.platform, s);
  const warehouseKey = canonicalWarehouseKey(s.platform, s);
  const stockKey = (s.warehouse_type==='wb_warehouse' ? 'fbw|' : '') + (s.stock_key || `${productKey}|${warehouseKey}`);
  db.prepare(`
    INSERT INTO stocks (platform, stock_key, nm_id, sku, offer_id, warehouse_id, warehouse_type,
      name, brand, subject, warehouse, qty_full, qty_available, updated_at)
    VALUES (@platform, @stock_key, @nm_id, @sku, @offer_id, @warehouse_id, @warehouse_type,
      @name, @brand, @subject, @warehouse, @qty_full, @qty_available, @updated_at)
    ON CONFLICT(stock_key) DO UPDATE SET
      nm_id=COALESCE(excluded.nm_id, nm_id), sku=COALESCE(excluded.sku, sku),
      offer_id=COALESCE(excluded.offer_id, offer_id), warehouse_id=COALESCE(excluded.warehouse_id, warehouse_id),
      warehouse_type=COALESCE(excluded.warehouse_type, warehouse_type), name=COALESCE(excluded.name, name),
      brand=COALESCE(excluded.brand, brand), subject=COALESCE(excluded.subject, subject),
      warehouse=COALESCE(excluded.warehouse, warehouse), qty_full=excluded.qty_full,
      qty_available=excluded.qty_available, updated_at=excluded.updated_at
  `).run({
    warehouse_id: s.warehouse_id ?? null,
    warehouse_type: s.warehouse_type ?? (warehouseKey.endsWith('product-level') ? 'product_level' : 'warehouse'),
    ...s,
    stock_key: stockKey,
    updated_at: now(),
  });
}

export function upsertFinance(f) {
  db.prepare(`
    INSERT INTO finance (platform, txn_id, date, type, amount, comment, raw_json)
    VALUES (@platform, @txn_id, @date, @type, @amount, @comment, @raw_json)
    ON CONFLICT(platform, txn_id) DO UPDATE SET
      date=excluded.date, type=excluded.type, amount=excluded.amount,
      comment=excluded.comment, raw_json=excluded.raw_json
  `).run(f);
}

export function logSyncRun(platform, job, startedAt, ok, records, error) {
  db.prepare(`INSERT INTO sync_runs (platform, job, started_at, finished_at, ok, records, error)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(platform, job, startedAt, now(), ok ? 1 : 0, records || 0, error ? String(error).slice(0, 500) : null);
}

export function logSyncBatch(platform, job, startedAt, status, records, error, windowFrom = null, windowTo = null) {
  db.prepare(`INSERT INTO sync_batches (platform, job, started_at, finished_at, window_from, window_to, status, records, error)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(platform, job, startedAt, now(), windowFrom, windowTo, status, records || 0, error ? String(error).slice(0, 500) : null);
}

export const kvGet = (k) => db.prepare('SELECT v FROM kv WHERE k = ?').get(k)?.v ?? null;
export const kvSet = (k, v) => db.prepare(
  'INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, String(v));

const createdAt = now();
db.prepare(`INSERT OR IGNORE INTO stores (platform, name, created_at, updated_at) VALUES (?, ?, ?, ?)`)
  .run('wb', 'Wildberries', createdAt, createdAt);
db.prepare(`INSERT OR IGNORE INTO stores (platform, name, created_at, updated_at) VALUES (?, ?, ?, ?)`)
  .run('ozon', 'Ozon', createdAt, createdAt);

export function upsertProduct(product) {
  db.prepare(`
    INSERT INTO products (platform, external_id, offer_id, title, brand, category, image_url, status, raw_json, cost_price, min_price, updated_at)
    VALUES (@platform, @external_id, @offer_id, @title, @brand, @category, @image_url, @status, @raw_json, @cost_price, @min_price, @updated_at)
    ON CONFLICT(platform, external_id) DO UPDATE SET
      offer_id=COALESCE(excluded.offer_id, offer_id), title=COALESCE(excluded.title, title),
      brand=COALESCE(excluded.brand, brand), category=COALESCE(excluded.category, category),
      image_url=COALESCE(excluded.image_url, image_url), status=excluded.status,
      raw_json=COALESCE(excluded.raw_json, raw_json), cost_price=COALESCE(excluded.cost_price, cost_price),
      min_price=COALESCE(excluded.min_price, min_price), updated_at=excluded.updated_at
  `).run({ status: 'observed', cost_price: 0, ...product, updated_at: now() });
}

export function writeAudit(action, entityType, entityId, detail = {}) {
  db.prepare(`INSERT INTO audit_logs (action, entity_type, entity_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(action, entityType || null, entityId == null ? null : String(entityId), JSON.stringify(detail), now());
}
