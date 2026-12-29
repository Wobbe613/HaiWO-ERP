export const promotionId=value=>{
  if(!/^[1-9]\d*$/.test(String(value)) || typeof value==='number'&&!Number.isSafeInteger(value)) throw new Error('WB 活动或商品编号无效');
  return String(value);
};
export function promotionArray(data,key) {
  const rows=data?.data?.[key];
  if(data?.error || !Array.isArray(rows)) throw new Error('WB 活动响应缺少完整明细，保留上次数据');
  return rows;
}
export function mergePromotionDetails(list,details,now=Date.now()) {
  const byId=new Map(details.map(row=>[String(row.id),row]));
  return list.map(row=>{
    const detail=byId.get(String(row.id));
    if(detail)return {...row,...detail};
    if(Number.isFinite(Date.parse(row.endDateTime)) && Date.parse(row.endDateTime)<now) return {...row,details_missing:true};
    throw new Error('WB 当前或即将开始活动详情未返回完整，保留上次数据');
  });
}
export async function collectPromotionPages(request,key) {
  const all=[],seen=new Set(),limit=1000;
  for(let offset=0;offset<1000000;offset+=limit) {
    const rows=promotionArray(await request({limit,offset}),key);
    if(rows.length>limit) throw new Error('WB 活动分页长度异常');
    for(const row of rows) {const id=promotionId(row.id);if(seen.has(id))throw new Error('WB 活动分页重复，保留上次数据');seen.add(id);all.push(row);}
    if(rows.length<limit) return all;
  }
  throw new Error('WB 活动分页超过保护上限');
}
export function installWbPromotions(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS wb_promotions(id TEXT PRIMARY KEY,raw_json TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS wb_promotion_items(promotion_id TEXT,nm_id TEXT,raw_json TEXT NOT NULL,PRIMARY KEY(promotion_id,nm_id));
    CREATE TABLE IF NOT EXISTS wb_promotion_status(promotion_id TEXT PRIMARY KEY,state TEXT NOT NULL,last_success TEXT,last_error TEXT);
    CREATE TABLE IF NOT EXISTS wb_promotion_prices(nm_id TEXT PRIMARY KEY,raw_json TEXT NOT NULL,updated_at TEXT NOT NULL);`);
}
export function optionalMoney(value) {
  if(value==null || value==='') return null;
  const n=Number(value);if(!Number.isFinite(n)||n<0)throw new Error('WB 活动价格格式无效');return n;
}
export function promotionParticipation(promo) {
  const count=value=>(typeof value==='number'||typeof value==='string') && value!=='' && Number.isSafeInteger(Number(value)) && Number(value)>=0?Number(value):null;
  const joined_count=count(promo.inPromoActionTotal),not_joined_count=count(promo.notInPromoActionTotal);
  const store_state=joined_count>0?'joined':joined_count===0 && not_joined_count>0?'not_joined':joined_count===0 && not_joined_count===0?'no_items':'unknown';
  return {joined_count,not_joined_count,store_state};
}
export function saveWbPromotions(db,snapshot,at=new Date().toISOString()) {
  const {promotions,prices,results,dateFrom,dateTo}=snapshot;
  const ids=new Set();
  for(const p of promotions) {
    const id=promotionId(p.id);if(ids.has(id))throw new Error('WB 活动编号重复');ids.add(id);
    if(!p.name || !Number.isFinite(Date.parse(p.startDateTime)) || !Number.isFinite(Date.parse(p.endDateTime)))throw new Error('WB 活动资料不完整');
  }
  const resultIds=new Set();
  for(const result of results) {
    if(!ids.has(String(result.id)))throw new Error('WB 活动明细不属于当前活动');
    if(resultIds.has(String(result.id)) || !['ready','unsupported','error'].includes(result.state))throw new Error('WB 活动读取状态无效');
    resultIds.add(String(result.id));
    if(result.state==='ready') {
      const seen=new Set();
      for(const row of result.rows) {const id=promotionId(row.id);if(seen.has(id)||typeof row.inAction!=='boolean')throw new Error('WB 活动商品重复或参与状态无效');seen.add(id);optionalMoney(row.price);optionalMoney(row.planPrice);optionalMoney(row.discount);optionalMoney(row.planDiscount);}
    }
  }
  if(resultIds.size!==ids.size)throw new Error('WB 活动读取状态不完整');
  for(const price of prices)promotionId(price.nmID);
  db.exec('SAVEPOINT wb_promotions');
  try {
    db.exec('UPDATE wb_promotions SET active=0; DELETE FROM wb_promotion_prices;');
    const write=db.prepare('INSERT INTO wb_promotions VALUES(?,?,1,?) ON CONFLICT(id) DO UPDATE SET raw_json=excluded.raw_json,active=1,updated_at=excluded.updated_at');
    for(const p of promotions)write.run(String(p.id),JSON.stringify(p),at);
    const priceWrite=db.prepare('INSERT INTO wb_promotion_prices VALUES(?,?,?)');
    for(const price of prices)priceWrite.run(String(price.nmID),JSON.stringify(price),at);
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wb_catalog'").get()) {
      db.exec('UPDATE wb_catalog SET price_json=NULL,price_at=NULL');
      const update=db.prepare('UPDATE wb_catalog SET price_json=?,price_at=? WHERE nm_id=?');
      for(const price of prices)update.run(JSON.stringify(price),at,String(price.nmID));
      db.prepare("DELETE FROM kv WHERE k='wb_catalog_price_error'").run();
    }
    const itemWrite=db.prepare('INSERT INTO wb_promotion_items VALUES(?,?,?)');
    const statusWrite=db.prepare(`INSERT INTO wb_promotion_status VALUES(?,?,?,?) ON CONFLICT(promotion_id) DO UPDATE SET state=excluded.state,last_success=COALESCE(excluded.last_success,wb_promotion_status.last_success),last_error=excluded.last_error`);
    for(const result of results) {
      if(result.state!=='error') {
        db.prepare('DELETE FROM wb_promotion_items WHERE promotion_id=?').run(String(result.id));
        for(const row of result.rows || [])itemWrite.run(String(result.id),String(row.id),JSON.stringify(row));
      }
      statusWrite.run(String(result.id),result.state,result.state==='error'?null:at,result.error || null);
    }
    db.prepare("INSERT INTO kv(k,v) VALUES('wb_promotions_sync',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(JSON.stringify({dateFrom,dateTo,completedAt:at,count:promotions.length,priceCount:prices.length,failedActivities:results.filter(r=>r.state==='error').length}));
    db.exec('RELEASE SAVEPOINT wb_promotions');
  }catch(error){db.exec('ROLLBACK TO SAVEPOINT wb_promotions');db.exec('RELEASE SAVEPOINT wb_promotions');throw error;}
}
export function promotionPriceRow(id,card,price,item,state) {
  const sizes=price?.sizes || [];
  const amounts=key=>sizes.map(size=>optionalMoney(size[key])).filter(value=>value!=null);
  const range=key=>{const values=amounts(key);return values.length?{min:Math.min(...values),max:Math.max(...values)}:{min:null,max:null};};
  return {platform:'wb',nm_id:String(id),title:card?.title || '未同步商品标题',vendor_code:card?.vendorCode || price?.vendorCode || '',
    original:range('price'),discounted:range('discountedPrice'),club:range('clubDiscountedPrice'),currency:price?.currencyIsoCode4217 || null,discount:optionalMoney(price?.discount),
    threshold:state==='unsupported'?null:optionalMoney(item?.planPrice),required_discount:state==='unsupported'?null:optionalMoney(item?.planDiscount),threshold_currency:item?.currencyCode || null,
    calendar_price:state==='unsupported'?null:optionalMoney(item?.price),calendar_discount:state==='unsupported'?null:optionalMoney(item?.discount),
    in_action:state==='ready'?item?.inAction ?? null:null,reported:state==='ready'&&Boolean(item)};
}
