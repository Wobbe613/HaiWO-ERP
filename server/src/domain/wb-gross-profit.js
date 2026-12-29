export function installWbCosts(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS wb_sku_costs (
    nm_id TEXT PRIMARY KEY, sku TEXT NOT NULL COLLATE NOCASE UNIQUE,
    product_cny REAL, product_rub REAL, freight_cny REAL NOT NULL, freight_rub REAL NOT NULL,
    commission_pct REAL, commission_rub REAL, delivery_rub REAL, storage_rub REAL,
    acquiring_rub REAL, redemption_rub REAL, loss_rub REAL, price_rub REAL,
    recorded_at TEXT NOT NULL
  )`);
}

export function wbCosts(db) {
  return db.prepare('SELECT * FROM wb_sku_costs ORDER BY sku').all();
}

function monday(day) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}

const cents = value => value == null ? null : Math.round(value * 100);
const rub = value => value == null ? null : value / 100;
const difference = (value, ...charges) => [value, ...charges].includes(null)
  ? null : charges.reduce((sum, charge) => sum - charge, value);
const fields = ['goods_settlement', 'delivery', 'product_cost', 'freight', 'storage', 'penalty',
  'deduction', 'acceptance', 'additional_payment', 'points', 'points_commission', 'payment_schedule'];

function totals(rows) {
  const total = { sold: 0, returned: 0, missing: 0 };
  const sums = Object.fromEntries(fields.map(key => [key, 0]));
  for (const row of rows) {
    total.sold += row.sold;
    total.returned += row.returned;
    if (row.missing_cost) total.missing += row.sold;
    for (const key of fields) {
      const value = cents(row[key]);
      sums[key] = value == null || sums[key] == null ? null : sums[key] + value;
    }
  }
  const { goods_settlement, delivery, product_cost, freight, ...other } = sums;
  const fees = Object.values(other).includes(null) ? null : Object.values(other).reduce((sum, fee) => sum + fee, 0);
  const gross = difference(goods_settlement, delivery, product_cost, freight);
  const payable = difference(goods_settlement, delivery, fees);
  return {
    ...total, ...Object.fromEntries(fields.map(key => [key, rub(sums[key])])),
    fees: rub(fees), payable: rub(payable), gross: rub(gross),
    after_fees: rub(difference(payable, product_cost, freight)),
    margin: goods_settlement > 0 && gross != null ? Math.round(gross / goods_settlement * 10000) / 100 : null,
  };
}

// The settlement date determines period attribution. A refund alone does not
// establish that the returned unit has been inspected and restored to stock.
export function wbProfitReport(records, costs) {
  const byId = new Map(costs.map(cost => [cost.nm_id, cost]));
  const bySku = new Map(costs.map(cost => [cost.sku.toUpperCase(), cost]));
  const groups = { order: new Map(), day: new Map(), week: new Map(), month: new Map() };
  const rows = records.filter(row => row.currency === 'RUB');
  const settledIds = new Set(rows.filter(row => ['Продажа', 'Возврат'].includes(row.operation))
    .map(row => row.order_id).filter(Boolean));
  for (const row of rows) {
    const cost = byId.get(row.nm_id) || (!row.nm_id || row.nm_id === '0' ? bySku.get(row.sku.toUpperCase()) : null);
    const sale = row.operation === 'Продажа';
    row.sold = sale ? Number(row.quantity) : 0;
    row.returned = row.operation === 'Возврат' ? Number(row.quantity) : 0;
    row.missing_cost = sale && (!Number.isInteger(row.sold) || row.sold < 1 || cost?.product_rub == null || cost.freight_rub == null);
    row.product_cost = row.missing_cost ? null : sale ? rub(cents(cost.product_rub) * row.sold) : 0;
    row.freight = sale && row.sold > 0 && cost?.freight_rub != null
      ? rub(cents(cost.freight_rub) * row.sold) : sale ? null : 0;
    row.gross = rub(difference(cents(row.goods_settlement), cents(row.delivery), cents(row.product_cost), cents(row.freight)));
    const day = row.date.slice(0, 10);
    const keys = { day, week: monday(day), month: day.slice(0, 7) };
    // Storage, deductions and supply-level charges may have an internal reference
    // in srid, but it is not a customer order.
    const billable = row.sold || row.returned || fields.some(field => row[field] !== 0);
    if (billable) keys.order = row.linked_order || settledIds.has(row.order_id) ? row.order_id : '';
    for (const [dimension, key] of Object.entries(keys)) {
      const buckets = groups[dimension];
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(row);
    }
  }
  const report = { total: rows.length ? totals(rows) : null, excluded: records.length - rows.length,
    missingSkus: [...new Set(rows.filter(row => row.missing_cost).map(row => row.sku || row.nm_id))] };
  for (const [dimension, buckets] of Object.entries(groups)) {
    report[dimension] = Array.from(buckets, ([key, entries]) => {
      const dates = entries.map(r => r.date.slice(0, 10)).sort();
      const sku = dimension === 'order' && key ? [...new Set(entries.map(r => r.sku.toUpperCase()).filter(Boolean))].join(', ') : '';
      return { key, sku, start: dates[0], end: dates.at(-1), ...totals(entries) };
    }).sort((a, b) => b.end.localeCompare(a.end) || b.key.localeCompare(a.key));
  }
  return report;
}
