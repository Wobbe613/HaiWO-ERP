// Review recent seller orders against today's configuration without replaying them.
export const warehouseCode = `CASE WHEN json_valid(raw_json) THEN COALESCE(
  json_extract(raw_json,'$.warehouseId'),json_extract(raw_json,'$.warehouse_id'),
  json_extract(raw_json,'$.delivery_method.warehouse_id'),json_extract(raw_json,'$.analytics_data.warehouse_id')) END`;

export function coverage(source,shop,inventory) {
  const groups=new Map();
  const orders=source.prepare(`SELECT warehouse, ${warehouseCode} AS code,products_json
    FROM erp_orders WHERE platform=? AND fulfillment='fbs'
      AND created_at >= date('now','-30 days') AND julianday(created_at)>=julianday('now','-30 days')`);
  for(const order of orders.iterate(shop.platform)){
    const source=String(order.warehouse??'').trim(), code=String(order.code??'').trim();
    let lines;
    try {lines=JSON.parse(order.products_json)} catch {}
    if(!Array.isArray(lines)||!lines.length) lines=[{}];
    const seen=new Set();
    for(const line of lines) {
      const variant=shop.platform==='wb' ? line?.chrtId??line?.chrtID : line?.sku;
      const sku=String(variant??'').trim();
      const offer=String(line?.offer_id??'').trim();
      const key=JSON.stringify([source,code,sku,offer]);
      if(seen.has(key))continue;
      seen.add(key);
      if(!groups.has(key))groups.set(key,{shopId:shop.id,source,code,sku,offer,
        warehouseId:inventory.match(shop.id,source,code),orders:0});
      groups.get(key).orders++;
    }
  }
  return [...groups.values()];
}

export function checkVariant(source,shop,sku) {
  if(!source||shop.platform!=='wb')return;
  const card=source.prepare('SELECT card_json FROM wb_catalog WHERE nm_id=?').get(String(sku));
  if(!card)return;
  const ids=JSON.parse(card.card_json).sizes?.map(s=>String(s.chrtID??s.chrtId??'')).filter(Boolean)??[];
  if(!ids.includes(String(sku)))throw Object.assign(new Error(
    shop.name+' · '+sku+' 是 WB 商品卡编号，请按规格选择 chrtId'+(ids.length?'（'+ids.join('、')+'）':'')
  ),{status:400});
}
