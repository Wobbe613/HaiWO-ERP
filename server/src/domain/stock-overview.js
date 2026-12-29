import { catalogRow } from './wb-catalog.js';
import { ozonCatalog } from './ozon-workspace.js';

// Aggregate quantities before looking up product cards so metadata never multiplies stock.
export function platformOverview(db, query = {}, threshold = 10) {
  return stockOverview(db, query, threshold, true);
}
export function stockOverview(db, query = {}, threshold = 10, platformOnly = false) {
  const aggregates = db.prepare(`SELECT platform, COALESCE(nm_id,sku,offer_id) pid,
    MAX(name) name, MAX(brand) brand, MAX(offer_id) offer_id,
    SUM(CASE WHEN warehouse_type='wb_warehouse' THEN qty_available ELSE 0 END) wb_warehouse_qty,
    SUM(CASE WHEN warehouse_type='seller_warehouse' THEN qty_available ELSE 0 END) seller_warehouse_qty,
    SUM(CASE WHEN warehouse_type='wb_warehouse' THEN 1 ELSE 0 END) wb_warehouse_rows,
    SUM(CASE WHEN warehouse_type='seller_warehouse' THEN 1 ELSE 0 END) seller_warehouse_rows,
    SUM(qty_available) total_qty, COUNT(*) warehouses_cnt,
    SUM(CASE WHEN warehouse_type='ozon_fbo' THEN qty_available ELSE 0 END) fbo_qty,
    SUM(CASE WHEN warehouse_type='ozon_fbs' THEN qty_available ELSE 0 END) fbs_qty,
    SUM(CASE WHEN warehouse_type='ozon_fbo' THEN 1 ELSE 0 END) fbo_rows,
    SUM(CASE WHEN warehouse_type='ozon_fbs' THEN 1 ELSE 0 END) fbs_rows,
    GROUP_CONCAT(warehouse || ': ' || qty_available, ' | ') warehouse_detail, MAX(updated_at) updated_at
    FROM ${platformOnly ? 'platform_stocks' : 'stocks'} WHERE (? IS NULL OR platform=?) GROUP BY platform,COALESCE(nm_id,sku,offer_id)
    ORDER BY total_qty ASC`).all(query.platform || null, query.platform || null);
  const cards = new Map();
  if (query.platform !== 'ozon') {
    for (const record of db.prepare(`SELECT c.*,n.alias FROM wb_catalog c
      LEFT JOIN wb_product_notes n ON n.nm_id=c.nm_id WHERE c.active=1`).all()) {
      cards.set(record.nm_id, catalogRow(record));
    }
  }
  // A missing inventory row must not hide an active product or imply zero stock.
  const stockIds = new Set(aggregates.filter(row => row.platform === 'wb').map(row => row.pid));
  for (const pid of cards.keys()) {
    if (!stockIds.has(pid)) aggregates.push({platform:'wb',pid,total_qty:null,
      wb_warehouse_qty:null,seller_warehouse_qty:null,wb_warehouse_rows:0,seller_warehouse_rows:0,
      warehouses_cnt:0,warehouse_detail:null,updated_at:null});
  }
  const ozonCards=new Map((query.platform==='wb'?[]:ozonCatalog(db)).map(c=>[c.pid,c]));
  const ozonStockIds=new Set(aggregates.filter(r=>r.platform==='ozon').map(r=>r.pid));
  for(const [pid,card] of ozonCards)if(!ozonStockIds.has(pid))aggregates.push({platform:'ozon',pid,offer_id:card.offer_id,total_qty:null,warehouses_cnt:0,updated_at:null});
  const products = new Map(db.prepare('SELECT platform,external_id,title,brand,offer_id,image_url FROM products').all()
    .map(row => [row.platform + ':' + row.external_id, row]));
  const text = String(query.q || '').trim().toLowerCase();
  return aggregates.map(row => {
    const card = row.platform === 'wb' ? cards.get(row.pid) : ozonCards.get(row.pid);
    const product = products.get(row.platform + ':' + row.pid);
    return { ...row,
      name: card?.title || product?.title || row.name || '',
      alias: card?.alias || '',
      brand: card?.brand || product?.brand || row.brand || '',
      offer_id: card?.vendor_code || card?.offer_id || product?.offer_id || row.offer_id || '',
      product_id:card?.product_id || null,
      fbo_reported:row.fbo_rows>0,fbs_reported:row.fbs_rows>0,
      image_url: card?.image_url || product?.image_url || null,
      barcodes: card?.barcodes || [],
      stock_reported: row.warehouses_cnt > 0,
      wb_warehouse_reported: row.wb_warehouse_rows > 0,
      seller_warehouse_reported: row.seller_warehouse_rows > 0,
    };
  }).filter(row => (!text || [row.name,row.alias,row.brand,row.offer_id,row.pid,...row.barcodes]
    .some(value => String(value || '').toLowerCase().includes(text)))
    && (query.lowOnly !== '1' || row.stock_reported && row.total_qty <= threshold));
}
