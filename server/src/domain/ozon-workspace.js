export const number=value=>{const raw=value?.amount ?? value;return raw==null || raw===''?null:Number.isFinite(Number(raw))?Number(raw):null;};
export function installOzonWorkspace(db){db.exec(`
 CREATE TABLE IF NOT EXISTS ozon_catalog(product_id TEXT PRIMARY KEY,sku TEXT,offer_id TEXT,active INTEGER NOT NULL DEFAULT 1,card_json TEXT NOT NULL,price_json TEXT,updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS ozon_product_notes(product_id TEXT PRIMARY KEY,alias TEXT NOT NULL DEFAULT '',cost_amount REAL,cost_currency TEXT NOT NULL DEFAULT 'CNY',note TEXT NOT NULL DEFAULT '',updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS ozon_cache(cache_key TEXT PRIMARY KEY,raw_json TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS idx_ozon_catalog_sku ON ozon_catalog(sku);
 `);}
export function ozonCard(row){
 const card=JSON.parse(row.card_json),price=row.price_json?JSON.parse(row.price_json):null;
 const photos=[card.primary_image,card.images].flat().filter(x=>typeof x==='string' && x.trim());
 return {platform:'ozon',product_id:row.product_id,pid:row.sku || row.product_id,sku:row.sku,offer_id:row.offer_id,
  title:card.name || row.offer_id,name:card.name || row.offer_id,alias:row.alias || '',brand:card.brand || '',
  image_url:photos[0] || null,photos:[...new Set(photos)],barcodes:card.barcodes || [],active:Boolean(row.active),
  status:card.statuses?.status_name || card.statuses?.status || '',status_description:card.statuses?.status_description || '',
  price:number(price?.price?.price ?? card.price),marketing_price:number(price?.price?.marketing_seller_price),
  old_price:number(price?.price?.old_price ?? card.old_price),min_price:number(price?.price?.min_price ?? card.min_price),
  currency:price?.price?.currency_code || card.currency_code || null,marketing_actions:price?.marketing_actions?.actions || [],
  cost_amount:row.cost_amount ?? null,cost_currency:row.cost_currency || 'CNY',note:row.note || '',updated_at:row.updated_at};
}
export function ozonCatalog(db,{archived=false}={}){
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ozon_catalog'").get())return [];
 return db.prepare(`SELECT c.*,n.alias,n.cost_amount,n.cost_currency,n.note FROM ozon_catalog c LEFT JOIN ozon_product_notes n USING(product_id) ${archived?'':'WHERE c.active=1'}`).all().map(ozonCard);
}
export function saveOzonCatalog(db,cards,prices){
 const ids=new Set(),skus=new Set(),priceMap=new Map(prices.map(p=>[String(p.product_id),p]));
 for(const c of cards){if(!c.id || !c.sku || ids.has(String(c.id)) || skus.has(String(c.sku)))throw new Error('Ozon 商品目录缺少编码或存在重复编码，保留上次数据');ids.add(String(c.id));skus.add(String(c.sku));}
 db.exec('SAVEPOINT ozon_catalog_save');try{
  db.prepare('UPDATE ozon_catalog SET active=0').run();
  const insert=db.prepare(`INSERT INTO ozon_catalog VALUES(?,?,?,?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET sku=excluded.sku,offer_id=excluded.offer_id,active=excluded.active,card_json=excluded.card_json,price_json=excluded.price_json,updated_at=excluded.updated_at`);
  for(const c of cards)insert.run(String(c.id),String(c.sku),c.offer_id || '',c.is_archived || c.is_autoarchived?0:1,JSON.stringify(c),priceMap.has(String(c.id))?JSON.stringify(priceMap.get(String(c.id))):null,new Date().toISOString());
  db.exec('RELEASE ozon_catalog_save');
 }catch(e){db.exec('ROLLBACK TO ozon_catalog_save;RELEASE ozon_catalog_save');throw e;}
}
/** Ozon's present includes reserved. Distinct fulfillment schemes must never overwrite each other. */
export function ozonStockRows(items){
 const rows=[],seen=new Set();
 for(const item of items){
  if(!item.product_id || !Array.isArray(item.stocks))throw new Error('Ozon 库存返回不完整，保留上次快照');
  for(const s of item.stocks){
   const type=String(s.type || '').toLowerCase();if(!['fbo','fbs','rfbs','fbp','crossborder'].includes(type))throw new Error('Ozon 返回未识别的仓库类型：'+type);
   const present=number(s.present),reserved=number(s.reserved),sku=String(s.sku || item.sku || '');
   if(!sku || !Number.isSafeInteger(present) || !Number.isSafeInteger(reserved) || present<0 || reserved<0)throw new Error('Ozon 库存数量或 SKU 缺失');
   const warehouseId=type+':'+(s.shipment_type || 'general')+':'+(s.quant_code || '');
   const key=item.product_id+':'+warehouseId;if(seen.has(key))throw new Error('Ozon 库存快照存在重复记录');seen.add(key);
   rows.push({platform:'ozon',nm_id:sku,sku,offer_id:item.offer_id || null,warehouse_type:'ozon_'+type,warehouse_id:warehouseId,
    warehouse:type.toUpperCase()+(type==='fbo'?' · Ozon 平台仓':type==='fbs'?' · 卖家仓':''),
    name:null,brand:null,subject:null,qty_full:present,qty_available:Math.max(0,present-reserved)});
  }
 }
 return rows;
}
export function replaceOzonStocks(db,rows,upsert){db.exec('SAVEPOINT ozon_stock_save');try{
 db.prepare("DELETE FROM stocks WHERE platform='ozon'").run();for(const row of rows)upsert(row);db.exec('RELEASE ozon_stock_save');
 }catch(e){db.exec('ROLLBACK TO ozon_stock_save;RELEASE ozon_stock_save');throw e;}}

export function ozonPromotionRows(catalog,joined,candidates){
 const products=new Map(catalog.map(p=>[p.product_id,p])),rows=new Map();
 for(const [list,participating] of [[candidates,false],[joined,true]])for(const raw of list){
  const id=String(raw.id);if(!id || id==='undefined')throw new Error('活动商品编码缺失');const p=products.get(id);
  rows.set(id,{...(p || {product_id:id,pid:id,title:'未返回商品资料',offer_id:''}),participating,
   action_price:number(raw.action_price),max_action_price:number(raw.max_action_price),activity_currency:raw.action_price?.currency || raw.price?.currency || null,
   activity_current_price:number(raw.price),min_stock:number(raw.min_stock),recommended_stock:number(raw.recommended_stock),
   add_mode:raw.add_mode || '',current_boost:number(raw.current_boost),min_boost:number(raw.min_boost),max_boost:number(raw.max_boost),
   price_min_elastic:number(raw.price_min_elastic),price_max_elastic:number(raw.price_max_elastic)});
 }
 return [...rows.values()];
}
