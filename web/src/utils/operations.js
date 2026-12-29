export function actionsFor(stores, pending, warnings) {
  const names = new Map(stores.map(s => [s.id, s.name]));
  const dispatch = [], returns = [];
  for (const task of pending) {
    if (!names.has(task.shopId)) continue;
    const shipping = task.warehouseId == null;
    (shipping ? dispatch : returns).push({
      title: task.localSku || task.sku,
      label: names.get(task.shopId) + ' · ' + task.orderId,
      detail: shipping ? task.reason || '待确认发货仓' : '到仓后验收',
      value: (shipping ? task.shipped ?? task.qty : task.qty - (task.received ?? 0)) + ' 件'
    });
  }
  const low = warnings.filter(row => row.onHand || row.reserved)
    .map(row => ({...row, gap: row.threshold - row.available}))
    .sort((a,b) => b.gap - a.gap);
  return {dispatch, returns, low};
}
