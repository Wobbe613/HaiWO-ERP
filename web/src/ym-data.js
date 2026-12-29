import {timeline,num} from './ym-report.js';
export const round=n=>Math.round(n*100)/100;
export const sum=(rows,key)=>round(rows.reduce((s,r)=>s+(r[key]||0),0));
export const group=(rows,key)=>{
 const m=new Map();
 for(const r of rows){const k=key(r);if(!m.has(k))m.set(k,[]);m.get(k).push(r)}
 return [...m.values()];
};
export const openPO=p=>['待采购','已下单','运输中'].includes(p.status);
export function replenish(orders,offers,settings,window){
 const dates=timeline(window,Date.now()-86400000);
 const bySku=new Map(offers.map(o=>[o.shopId+':'+o.sku,o]));
 const agg=new Map();
 for(const o of orders){
  if(o.model!=='FBS'||o.status==='CANCELLED'||!dates.includes(o.date))continue;
  for(const i of o.items){
   const ref=o.shopId+':'+i.sku,offer=bySku.get(ref),local=offer?.local;
   const k=local?'local:'+local.id:ref;
   if(!agg.has(k))agg.set(k,{sku:local?.sku||i.sku,offer,local,units:0,shops:new Set()});
   const r=agg.get(k);r.units+=i.quantity;r.shops.add(o.shop);
  }
 }
 return [...agg.values()].map(r=>{
  const daily=r.units/window;
  const incoming=r.local?sum(settings.purchases.filter(p=>p.sku===r.sku&&openPO(p)),'qty'):0;
  return {...r,shop:[...r.shops].join(' / '),daily:round(daily),available:r.local?.available,incoming:r.local?incoming:null,
   cover:r.local&&daily?round(r.local.available/daily):null,
   suggest:r.local?Math.max(0,Math.ceil(daily*(settings.days+settings.safety))-r.local.available-incoming):null};
 }).sort((a,b)=>b.suggest-a.suggest||b.units-a.units);
}
export function statements(rows){
 return group(rows,r=>JSON.stringify([r.shopId,r.currency])).map(items=>{
  const r={shop:items[0].shop,currency:items[0].currency,count:items.length};
  for(const k of ['paid','refund','fees','subsidy','balance'])r[k]=sum(items,k);
  return r;
 })
}
export function reconcile(orders,stats,rate){
 const map=new Map();
 for(const r of stats)map.set(r.shopId+':'+r.order,{s:r});
 for(const o of orders){
  const k=o.shopId+':'+o.order_id;
  map.set(k,{...map.get(k),o});
 }
 return [...map.values()].map(({o,s})=>{
  const currency=s?.currency||o?.currency;
  const diff=o&&s&&o.payment!=null&&s.currency===o.currency?round(s.paid-o.payment):null;
  const result=!s?'缺统计记录':!o?'缺订单记录':o.status==='CANCELLED'?'已取消':s.refund?'有退款':diff==null?'币种或金额待核':diff?'金额不同':'一致';
  return {shop:o?.shop||s?.shop,order:s?.order||o?.order_id,currency,amount:o?.payment,paid:s?.paid,refund:s?.refund,diff,result,
   cny:s?(currency==='CNY'?s.balance:currency==='RUB'&&rate?round(s.balance/rate):null):null}
 });
}
