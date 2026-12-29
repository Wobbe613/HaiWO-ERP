/** Replace only the FBW cache. Preserve old platform seller records as inactive history. */
export function replaceWbStockSnapshot(db, stocks, upsertStock) {
  if (!Array.isArray(stocks)) throw new Error('WB 库存快照缺少明细');
  for (const row of stocks) {
    if (row.platform !== 'wb' || row.warehouse_type !== 'wb_warehouse' || !Number.isSafeInteger(row.qty_available) || row.qty_available < 0
      || !Number.isSafeInteger(row.qty_full) || row.qty_full < 0) throw new Error('WB 库存快照无效，保留上次库存');
  }
  const metadata = new Map();
  for (const row of db.prepare("SELECT nm_id,offer_id,name,brand,subject FROM stocks WHERE platform='wb' AND warehouse_type='wb_warehouse'").all()) {
    const key = row.nm_id ?? row.offer_id;
    const previous = metadata.get(key) || {};
    for (const field of ['offer_id', 'name', 'brand', 'subject']) if (row[field]) previous[field] = row[field];
    metadata.set(key, previous);
  }
  db.exec('SAVEPOINT wb_stock_snapshot');
  try {
    db.prepare("DELETE FROM stocks WHERE platform='wb' AND warehouse_type='wb_warehouse'").run();
    for (const row of stocks) {
      const previous = metadata.get(row.nm_id ?? row.offer_id) || {};
      const merged = { ...row };
      for (const field of ['offer_id', 'name', 'brand', 'subject']) merged[field] = row[field] ?? previous[field] ?? null;
      upsertStock(merged);
    }
    db.exec('RELEASE SAVEPOINT wb_stock_snapshot');
  } catch (error) {
    db.exec('ROLLBACK TO SAVEPOINT wb_stock_snapshot');
    db.exec('RELEASE SAVEPOINT wb_stock_snapshot');
    throw error;
  }
  return stocks.length;
}
