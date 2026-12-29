const id = value => {
  if (!/^[1-9]\d*$/.test(String(value)) || (typeof value === 'number' && !Number.isSafeInteger(value))) throw new Error('WB 商品卡片缺少有效 nmID');
  return String(value);
};
export function installWbCatalog(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS wb_catalog(nm_id TEXT PRIMARY KEY,card_json TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,imported_at TEXT NOT NULL,price_json TEXT,price_at TEXT);
    CREATE TABLE IF NOT EXISTS wb_product_notes(nm_id TEXT PRIMARY KEY,alias TEXT NOT NULL DEFAULT '',cost_amount REAL,cost_currency TEXT NOT NULL DEFAULT 'CNY',note TEXT NOT NULL DEFAULT '',updated_at TEXT NOT NULL);`);
}
export async function collectWbCards(request) {
  let cursor={limit:100}; const rows=new Map(); const cursors=new Set();
  for(let page=0;page<1000;page++) {
    const data=await request({settings:{sort:{ascending:true},cursor,filter:{withPhoto:-1}}});
    if(data?.error || !Array.isArray(data?.cards) || !Number.isSafeInteger(data.cursor?.total) || data.cursor.total<0 || data.cursor.total!==data.cards.length || data.cards.length>100) throw new Error('WB 商品卡片响应不完整，保留上次目录');
    for(const card of data.cards) {const key=id(card.nmID);if(rows.has(key)) throw new Error('WB 商品分页重复，保留上次目录');rows.set(key,card);}
    if(data.cursor.total<100) return [...rows.values()];
    const next={limit:100,updatedAt:data.cursor.updatedAt,nmID:data.cursor.nmID};
    if(!next.updatedAt || !Number.isFinite(Date.parse(next.updatedAt))) throw new Error('WB 商品分页时间无效');
    id(next.nmID); const key=JSON.stringify(next);
    if(cursors.has(key)) throw new Error('WB 商品分页未推进');
    cursors.add(key);cursor=next;
  }
  throw new Error('WB 商品分页超过保护上限');
}
export function saveWbCatalog(db,cards,prices=null,at=new Date().toISOString()) {
  const seen=new Set();
  for(const card of cards) {const key=id(card.nmID);if(seen.has(key)) throw new Error('WB 商品卡片重复');seen.add(key);}
  const priceMap=new Map((prices || []).map(row=>[id(row.nmID),row]));
  db.exec('SAVEPOINT wb_catalog');
  try {
    db.prepare('UPDATE wb_catalog SET active=0').run();
    const write=db.prepare(`INSERT INTO wb_catalog(nm_id,card_json,active,imported_at,price_json,price_at) VALUES(?,?,1,?,?,?)
      ON CONFLICT(nm_id) DO UPDATE SET card_json=excluded.card_json,active=1,imported_at=excluded.imported_at,
      price_json=COALESCE(excluded.price_json,wb_catalog.price_json),price_at=COALESCE(excluded.price_at,wb_catalog.price_at)`);
    for(const card of cards) {const price=priceMap.get(String(card.nmID));write.run(String(card.nmID),JSON.stringify(card),at,price?JSON.stringify(price):null,price?at:null);}
    db.prepare("INSERT INTO kv(k,v) VALUES('wb_catalog_sync',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(JSON.stringify({count:cards.length,completedAt:at,pricesUpdated:prices!==null}));
    db.exec('RELEASE SAVEPOINT wb_catalog');
  }catch(error){db.exec('ROLLBACK TO SAVEPOINT wb_catalog');db.exec('RELEASE SAVEPOINT wb_catalog');throw error;}
}
export function safePhoto(value) {
  try {const url=new URL(value);return url.protocol==='https:' && (url.hostname.endsWith('.wbbasket.ru') || url.hostname.endsWith('.wb.ru') || url.hostname.endsWith('.wildberries.ru'))?url.href:null;}catch{return null;}
}
export function wbThumbnail(card) {
  for(const photo of Array.isArray(card?.photos) ? card.photos : []){
    for(const size of ['c246x328','square','c516x688','big','tm','hq']){
      const url=safePhoto(photo?.[size]);
      if(url)return url;
    }
  }
  return null;
}
export function catalogRow(record,stock={},sales={}) {
  const card=JSON.parse(record.card_json);const price=record.price_json?JSON.parse(record.price_json):null;
  const values=(price?.sizes || []).map(size=>size.discountedPrice).filter(value=>value!=null && value!=='' && Number.isFinite(Number(value)) && Number(value)>=0).map(Number);
  return {platform:'wb',nm_id:record.nm_id,title:card.title || '未返回标题',vendor_code:card.vendorCode || '',brand:card.brand || '',category:card.subjectName || '',
    image_url:wbThumbnail(card),
    variant_ids:(card.sizes || []).map(size=>size.chrtID ?? size.chrtId).filter(Boolean).map(String),
    variant_count:card.sizes?.length || 0,barcodes:(card.sizes || []).flatMap(size=>size.skus || []),
    price_min:values.length?Math.min(...values):null,price_max:values.length?Math.max(...values):null,currency:price?.currencyIsoCode4217 || null,price_at:record.price_at,
    stock_reported:stock.rows>0,wb_qty:Number(stock.wb_qty || 0),stock_at:stock.at || null,
    sold_30d:Number(sales.qty || 0),returns_30d:Number(sales.returns || 0),alias:record.alias || '',cost_amount:record.cost_amount ?? null,cost_currency:record.cost_currency || 'CNY',note:record.note || '',
    updated_at:card.updatedAt || null,imported_at:record.imported_at,active:Boolean(record.active)};
}
export function filterCatalog(rows,query,threshold=10) {
  const text=String(query.q || '').trim().toLowerCase();
  let result=rows.filter(row=>(!text || [row.title,row.vendor_code,row.nm_id,row.alias,row.brand,...row.barcodes].some(value=>String(value).toLowerCase().includes(text)))
    && (!query.category || row.category===query.category) && (!query.brand || row.brand===query.brand)
    && (query.stock!=='available' || row.wb_qty>0)
    && (query.stock!=='low' || (row.stock_reported && row.wb_qty<=threshold))
    && (query.stock!=='unreported' || !row.stock_reported));
  const sort=String(query.sort || 'updated');
  result.sort((a,b)=>sort==='stock_desc'?b.wb_qty-a.wb_qty:sort==='sold_desc'?b.sold_30d-a.sold_30d:String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  return result;
}
