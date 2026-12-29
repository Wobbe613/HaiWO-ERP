import {protect,unprotect} from './shop-registry.js';
import {broadcast} from './ws.js';
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status})};
const skuPattern=/^[^\x00-\x1f]{1,120}$/;
export const validOffer=id=>typeof id==='string'&&skuPattern.test(id)&&id.trim()===id;
export async function pages(key,path,field,body,request=fetch){
  const out=[],seen=new Set();
  let page='';
  do{
    if(seen.has(page)||seen.size>=500)fail('分页异常，请检查同步范围');
    seen.add(page);
    const url=new URL('https://api.partner.market.yandex.ru/'+path);
    url.searchParams.set('limit','50');
    if(page)url.searchParams.set('pageToken',page);
    const res=await request(url,{method:body?'POST':'GET',headers:{'Api-Key':key,'Content-Type':'application/json'},
      redirect:'error',body:JSON.stringify(body),signal:AbortSignal.timeout(30000)}).catch(()=>fail('无法连接 Yandex Market，请检查网络'));
    if(!res.ok)fail([401,403].includes(res.status)?'请核对 API-Key、店铺及读取权限':res.status===429?'平台限流，请稍后重试':'平台请求失败 HTTP '+res.status);
    const json=await res.json(),data=json.result??json;
    if(!Array.isArray(data[field]))fail('平台返回格式异常');
    out.push(...data[field]);
    page=data.paging?.nextPageToken;
  }while(page);
  return out;
}
export function normalize(order,campaign){
  if(String(order.campaignId)!==String(campaign)||order.fake)return null;
  if(!order.orderId||!Number.isFinite(Date.parse(order.creationDate))||!Array.isArray(order.items))fail('订单字段不完整');
  const items=order.items.map(i=>{
    if(!validOffer(i.offerId)||!Number.isSafeInteger(i.count)||i.count<0)fail('订单商品规格或数量异常');
    return {sku:i.offerId,name:i.offerName||i.offerId,quantity:i.count};
  });
  return {order_id:String(order.orderId),created_at:order.creationDate,updated_at:order.updateDate||order.creationDate,
    status:order.status,model:order.programType,warehouse_code:String(order.delivery?.warehouseId??''),
    fulfillment:order.programType==='FBS'?'fbs':'other',payment:order.prices?.payment?.value??null,
    currency:order.prices?.payment?.currencyId,items,products_json:JSON.stringify(items)};
}
export function yandex(db,inv,{seal=protect,open=unprotect,fetcher=fetch,offline=process.env.ERP_OFFLINE==='1'}={}){
 db.exec(`CREATE TABLE IF NOT EXISTS ym_stores(
 id TEXT PRIMARY KEY, campaign TEXT UNIQUE, business TEXT, name TEXT NOT NULL COLLATE NOCASE UNIQUE,
 secret TEXT NOT NULL, enabled INTEGER DEFAULT 1, success TEXT, issue TEXT, orders TEXT DEFAULT '[]', offers TEXT DEFAULT '[]')`);
 const running=new Set();
 const get=id=>db.prepare('SELECT * FROM ym_stores WHERE id=?').get(id)||fail('Yandex 店铺不存在',404);
 const list=()=>db.prepare('SELECT id,campaign,name,enabled,success,issue FROM ym_stores').all().map(r=>({
   id:r.id,platform:'yandex',name:r.name,configured:true,ready:!!r.enabled,enabled:!!r.enabled,clientId:r.campaign,
   issue:r.issue,orderStatus:{running:running.has(r.id),lastSuccessAt:r.success,lastError:r.issue},hasHolds:inv.hasHolds(r.id)
 }));
 async function sync(id){
   const r=get(id);
   if(!r.enabled||running.has(id)||offline)return;
   running.add(id);
   try{
     const key=open(r.secret);
     const raw=await pages(key,'v1/businesses/'+r.business+'/orders','orders',{campaignIds:[Number(r.campaign)],fake:false},fetcher);
     const orders=raw.map(o=>normalize(o,r.campaign)).filter(Boolean).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
     let offers=JSON.parse(r.offers),issue=null;
     try{
       offers=(await pages(key,'v2/campaigns/'+r.campaign+'/offers','offers',{},fetcher))
         .map(o=>({sku:o.offerId,status:o.status,price:o.campaignPrice?.value??o.basicPrice?.value}));
     }catch{issue='商品目录更新失败，已保留上次结果，请核对商品读取权限'}
     const now=get(id);
     if(!now.enabled||now.secret!==r.secret)return;
     db.exec('SAVEPOINT ym_sync');
     try{
       inv.reconcile(id,'yandex',orders.filter(o=>o.fulfillment==='fbs'&&['PROCESSING','DELIVERY','PICKUP','DELIVERED','CANCELLED'].includes(o.status)));
       db.prepare('UPDATE ym_stores SET orders=?,offers=?,success=?,issue=? WHERE id=?').run(JSON.stringify(orders),JSON.stringify(offers),new Date().toISOString(),issue,id);
       db.exec('RELEASE ym_sync');
     }catch(e){db.exec('ROLLBACK TO ym_sync;RELEASE ym_sync');throw e}
     broadcast({type:'data_changed',scope:'inventory'});
   }catch(e){
     if(get(id).secret===r.secret)db.prepare('UPDATE ym_stores SET issue=? WHERE id=?').run(e.status===400?e.message:'订单同步失败，已保留上次数据，请检查密钥和服务',id);
   }finally{running.delete(id);broadcast({type:'shops'});}
 }
 async function save(id,data){
   const old=id?get(id):null;
   const name=String(data.name??old?.name??'').trim(),campaign=String(data.campaign??old?.campaign??'').trim();
   if(!name||name.length>64||!/^\d+$/.test(campaign)||!Number.isSafeInteger(+campaign)||String(+campaign)!==campaign||+campaign<1)fail('请填写店铺名称和数字 Campaign ID');
   if(old&&old.campaign!==campaign)fail('不能更换店铺编号');
   if(data.enabled!=null&&typeof data.enabled!=='boolean')fail('启用状态有误');
   let secret=old?.secret,business=old?.business;
   if(!old||data.apiKey){
     if(offline)fail('离线模式不连接平台');
     const key=String(data.apiKey||'').trim();
     if(!/^[!-~]{1,8192}$/.test(key))fail('请填写有效的 API-Key');
     const found=(await pages(key,'v2/campaigns','campaigns',undefined,fetcher)).find(c=>String(c.id)===campaign);
     if(!found?.business?.id||!/^\d+$/.test(String(found.business.id)))fail('该密钥下找不到此 Campaign ID');
     business=String(found.business.id);
     if(old&&business!==old.business)fail('店铺所属账户不一致');
     secret=seal(key);
   }
   if(old&&JSON.stringify(get(id))!==JSON.stringify(old))fail('店铺已更新，请刷新后再试',409);
   id=id||'ym-'+campaign;
   try{
     if(old)db.prepare('UPDATE ym_stores SET name=?,secret=?,enabled=? WHERE id=?').run(name,secret,Number(data.enabled??old.enabled),id);
     else db.prepare('INSERT INTO ym_stores(id,name,campaign,business,secret) VALUES(?,?,?,?,?)').run(id,name,campaign,business,secret);
   }catch{fail('店名或 Campaign ID 已存在',409)}
   if(!old||data.enabled||data.apiKey)void sync(id);
   broadcast({type:'shops'});
   return list().find(s=>s.id===id);
 }
 function data(id){
   const r=get(id),orders=JSON.parse(r.orders);
   const offers=new Map(JSON.parse(r.offers).map(o=>[o.sku,{...o,code:o.sku}]));
   for(const o of orders)for(const i of o.items){
     if(!offers.has(i.sku))offers.set(i.sku,{sku:i.sku,code:i.sku,status:'仅订单'});
     offers.get(i.sku).name??=i.name;
   }
   return {orders,offers:[...offers.values()]};
 }
 function coverage(){
   const groups=new Map();
   for(const s of list().filter(s=>s.enabled))for(const o of data(s.id).orders.filter(o=>o.fulfillment==='fbs')){
     for(const sku of new Set(o.items.map(i=>i.sku))){
       const code=o.warehouse_code,k=JSON.stringify([s.id,sku,code]);
       if(!groups.has(k))groups.set(k,{shopId:s.id,source:'',code,sku,offer:sku,warehouseId:inv.match(s.id,'',code),orders:0});
       groups.get(k).orders++;
     }
   }
   return [...groups.values()];
 }
 const run=()=>{for(const s of list())if(s.enabled)void sync(s.id)};
 if(!offline){setTimeout(run,2000).unref();setInterval(run,120000).unref()}
 return {list,save,data,coverage,sync};
}
