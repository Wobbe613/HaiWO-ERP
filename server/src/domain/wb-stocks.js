export function wbStockItems(response) {
  const rows = Array.isArray(response) ? response
    : response?.data?.items ?? response?.result?.items ?? response?.items
      ?? response?.data ?? response?.result;
  if (!Array.isArray(rows)) throw new Error('WB 库存响应结构异常：缺少库存明细数组');
  return rows;
}

// The ERP stores one inventory row per product and warehouse. Sum size rows first.
export function aggregateWbStocks(rows) {
  const groups = new Map();
  for (const row of rows) {
    const nmId = row.nmId ?? row.nmID;
    const sku = row.barcode ?? row.chrtId;
    const offer = row.vendorCode || row.supplierArticle || row.article || null;
    if (nmId == null && sku == null && !offer) throw new Error('WB 库存明细缺少商品标识，已停止写入');
    const warehouseId = row.warehouseId ?? row.warehouseID ?? null;
    const warehouse = row.warehouseName || row.warehouse || null;
    const quantity = row.quantity;
    const q = quantity && typeof quantity === 'object' ? quantity : {};
    const fullValue = q.full ?? q.present ?? quantity;
    const availableValue = q.availableToOrder ?? q.available ?? q.present ?? quantity;
    const full = Number(fullValue);
    const available = Number(availableValue);
    if (fullValue == null || availableValue == null || fullValue === '' || availableValue === ''
      || !Number.isSafeInteger(full) || !Number.isSafeInteger(available) || full < 0 || available < 0) throw new Error('WB 库存数量格式异常，已停止写入');
    const product = nmId != null ? `nm:${nmId}` : offer ? `offer:${offer}` : `sku:${sku}`;
    const key = JSON.stringify([product, warehouseId ?? warehouse, row._erpWarehouseType ?? null]);
    const existing = groups.get(key);
    if (existing) {
      existing.qty_full += full;
      existing.qty_available += available;
      if (existing.sku !== (sku == null ? null : String(sku))) existing.sku = null;
    } else {
      groups.set(key, {
        platform: 'wb', nm_id: nmId == null ? null : String(nmId),
        sku: sku == null ? null : String(sku), offer_id: offer,
        warehouse_id: warehouseId, warehouse_type: row._erpWarehouseType || 'warehouse', warehouse,
        name: row.subject || row.name || null, brand: row.brand || null,
        subject: row.subject || null, qty_full: full, qty_available: available,
      });
    }
  }
  return [...groups.values()];
}
