import {unprotect} from './shop-registry.js';
import {pages} from './yandex.js';
import {broadcast} from './ws.js';
const day=t=>new Date(t+10800000).toISOString().slice(0,10);
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status})};
const finite=(v,min,max)=>{if(!Number.isFinite(v)||v<min||v>max)fail('数值超出范围');return v};
const text=(s,n=100)=>{if(typeof s!=='string'||s.length>n)fail('请检查文本长度');return s.trim()};
const subtotal=(rows,f)=>rows.reduce((n,r)=>n+Math.round((f(r)??0)*100),0)/100;
export function financial(o){
 const payments=o.payments||[],fees=o.commissions||[],sub=o.subsidies||[];
 return {order:String(o.id),date:o.creationDate?.slice(0,10),status:o.status,currency:o.currency,
  sku:(o.items||[]).map(i=>i.shopSku).join(' / '),
  paid:subtotal(payments,p=>p.type==='PAYMENT'?p.total:0),
  refund:subtotal(payments,p=>p.type==='REFUND'?Math.abs(p.total):0),
  fees:subtotal(fees,c=>c.actual),feeDetail:fees.map(c=>c.type+' '+c.actual).join(' / '),
  subsidy:subtotal(sub,p=>p.operationType==='ACCRUAL'?p.amount:-Math.abs(p.amount)),
  movements:payments.map(p=>[p.date,p.type,p.source,p.total].join(' ')).join(' / ')};
}
export function stockRows(warehouses,names){
 return warehouses.flatMap(w=>w.offers.map(o=>{
  const values=new Map(o.stocks.map(s=>[s.type,s.count]));
  return {warehouse:names.find(n=>n.id===w.warehouseId)?.name||String(w.warehouseId),whId:w.warehouseId,sku:o.offerId,
   fit:values.get('FIT'),hold:values.get('FREEZE'),available:values.get('AVAILABLE'),updated:o.updatedAt}
 }));
}
export function mountTools(app,db,handler,{offline=process.env.ERP_OFFLINE==='1'}={}){
 db.exec(`CREATE TABLE IF NOT EXISTS ym_cache(k TEXT PRIMARY KEY,stamp TEXT,issue TEXT,data TEXT);
 CREATE TABLE IF NOT EXISTS ym_ops(id INTEGER PRIMARY KEY,rev INTEGER,body TEXT);
 INSERT OR IGNORE INTO ym_ops VALUES(1,0,'{"days":21,"safety":7,"rate":null,"purchases":[]}')`);
 const state=()=>{const r=db.prepare('SELECT * FROM ym_ops WHERE id=1').get();return {...JSON.parse(r.body),rev:r.rev}};
 const running=new Set();
 const enabled=()=>db.prepare('SELECT id,business,campaign,secret FROM ym_stores WHERE enabled=1').all();
 const cache=k=>db.prepare('SELECT * FROM ym_cache WHERE k=?').get(k);
 const read=k=>{const r=cache(k);return {stamp:r?.stamp,issue:r?.issue,rows:JSON.parse(r?.data||'[]')}};
 async function collect(k,fn){
  try{
   const data=await fn();
   db.prepare('INSERT OR REPLACE INTO ym_cache VALUES(?,?,NULL,?)').run(k,new Date().toISOString(),JSON.stringify(data));
  }catch(e){
   const msg=e.status===400?e.message:'同步未完成，已保留上次结果';
   db.prepare('INSERT INTO ym_cache(k,issue) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET issue=excluded.issue').run(k,msg);
  }
 }
 async function update(r,shared){
  if(offline||running.has(r.id))return;
  running.add(r.id);
  try{
   const key=unprotect(r.secret),base='v2/campaigns/'+r.campaign,account='v2/businesses/'+r.business;
   if(shared){
    await collect('wh'+r.business,async()=> (await pages(key,account+'/warehouses','warehouses')).map(({id,name,campaignId})=>({id,name,campaignId})));
    await collect('promo'+r.business,async()=> (await pages(key,account+'/promos','promos',{})).map(p=>({id:p.id,name:p.name,mechanics:p.mechanics,start:p.startDateTime,end:p.endDateTime,participating:p.participating})));
   }
   await collect('stock'+r.id,async()=>stockRows(await pages(key,base+'/offers/stocks','warehouses',{}),read('wh'+r.business).rows));
   await collect('money'+r.id,async()=>{
    const now=Date.now();
    const all=await pages(key,base+'/stats/orders','orders',{dateFrom:day(now-29*86400000),dateTo:day(now)});
    return [...new Map(all.filter(o=>!o.fake).map(o=>[o.id,financial(o)])).values()]
   });
  }catch{await collect('money'+r.id,async()=>{throw Error()})}
  finally{running.delete(r.id)}
 }
 let bulk=false;
 async function refresh(){
  if(bulk||offline)return;
  bulk=true;
  try{
   const queue=enabled(),seen=new Set();
   async function worker(){
    while(queue.length){
     const r=queue.shift(),shared=!seen.has(r.business);seen.add(r.business);
     await update(r,shared);
    }
   }
   await Promise.all([worker(),worker()]);
  }finally{bulk=false}
 }
 if(!offline){setTimeout(refresh,6000).unref();setInterval(refresh,3600000).unref()}
 app.get('/api/ym-tools',handler(()=>{
  const list=enabled();
  return {...state(),bulk,shops:list.map(r=>({id:r.id,business:r.business,running:running.has(r.id),stock:read('stock'+r.id),money:read('money'+r.id)})),
    promos:[...new Set(list.map(r=>r.business))].map(b=>({business:b,...read('promo'+b)}))}
 }));
 app.post('/api/ym-tools/refresh',handler(async req=>{
  if(!req.body.id){void refresh();return {ok:true}}
  const r=enabled().find(s=>s.id===req.body.id);if(!r)fail('店铺未启用');
  await update(r,true);return {ok:true}
 }));
 app.post('/api/ym-tools/record',handler(req=>{
  const s=state(),v=req.body;
  if(v.rev!==s.rev)fail('同事已更新，请刷新后重新操作',409);
  if(v.type==='settings'){
    if(req.socket?.encrypted)fail('运营参数仅限主机修改',403);
    s.days=finite(v.days,1,180);s.safety=finite(v.safety,0,90);s.rate=v.rate==null?null:finite(v.rate,0.000001,10000)
  }else if(v.type==='purchase'){
    const p={sku:text(v.sku,120),supplier:text(v.supplier),note:text(v.note,300),qty:finite(v.qty,1,1000000),cost:finite(v.cost,0,100000000)};
    if(!p.sku||!Number.isInteger(p.qty)||!p.supplier)fail('请填写 SKU、供应商和整数数量');
    s.purchases.unshift({...p,id:s.rev+1,date:new Date().toISOString(),status:'待采购'});
  }else if(v.type==='stage'){
    const p=s.purchases.find(p=>p.id===v.id);
    if(!p||!['待采购','已下单','运输中','已到货','已取消'].includes(v.status))fail('请检查采购单');
    p.status=v.status;
  }else fail('未知操作');
  const rev=s.rev;delete s.rev;
  db.prepare('UPDATE ym_ops SET rev=rev+1,body=? WHERE id=1').run(JSON.stringify(s));
  broadcast({type:'data_changed',scope:'ym-tools'});return state()
 }));
}
