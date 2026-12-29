import {active,summary,num,quantity} from './ym-report.js';
const clock=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Moscow',hour:'2-digit',hourCycle:'h23'});
export const hour=o=>Number(clock.format(new Date(o.created_at)));
export const weekday=o=>(new Date(o.date).getUTCDay()+6)%7;
export const ratio=(a,b)=>b?(100*a/b).toFixed(1)+'%':'—';
export function change(n,p){
 if(n==null||p==null)return '—';
 if(!p)return n?'上期为零':'持平';
 return (n>p?'+':'')+ratio(n-p,p);
}
export function analyze(rows){
 const s=summary(rows);
 const currencies=new Map();
 for(const o of rows.filter(active)){
   if(o.payment==null||!o.currency||!Number.isFinite(+o.payment))continue;
   const t=currencies.get(o.currency)||{sum:0,n:0};
   t.sum+=Math.round(+o.payment*100);t.n++;
   currencies.set(o.currency,t);
 }
 const average=[...currencies].map(([c,v])=>num(v.sum/100/v.n)+' '+c).join(' / ')||'—';
 const currency=currencies.size===1?[...currencies.keys()][0]:null;
 const amountValue=currency&&!s.missing?currencies.get(currency).sum/100:null;
 return {...s,average,amountValue,currency,perOrder:s.valid?num(s.units/s.valid):'—',
   cancelPct:s.total?100*s.cancelled/s.total:null,
   cancelledAmount:summary(rows.filter(o=>!active(o)).map(o=>({...o,status:'COUNT'}))).amount,
   pending:rows.filter(o=>['PICKUP','DELIVERY'].includes(o.status)).length};
}
export function group(rows,kind){
 const map=new Map();
 function add(k,r){if(!map.has(k))map.set(k,[]);map.get(k).push(r)}
 for(const o of rows){
   if(kind==='sku'){
     const parts=new Map();
     for(const i of o.items)parts.set(i.sku,(parts.get(i.sku)||0)+i.quantity);
     for(const [sku,qty] of parts)add(sku,{...o,items:[{sku,quantity:qty}],multi:parts.size>1});
   }else add(kind==='shop'?o.shopId:kind==='hour'?hour(o):o.date,o);
 }
 return map;
}
export function breakdown(rows,prior,kind){
 const a=group(rows,kind),b=group(prior,kind),units=rows.filter(active).reduce((n,o)=>n+quantity(o),0);
 const keys=new Set([...a.keys(),...b.keys()]);
 return [...keys].map(key=>{
  const list=a.get(key)||[],prev=b.get(key)||[],data=analyze(list),old=analyze(prev);
  const exclusive=kind==='sku'?analyze(list.filter(o=>!o.multi)):data;
  const name=kind==='shop'?(list[0]||prev[0]).shop:kind==='hour'?String(key).padStart(2,'0')+':00':key;
  return {...data,key,name,amount:exclusive.amount,amountValue:exclusive.amountValue,
    average:exclusive.average,cancelledAmount:exclusive.cancelledAmount,
    delta:data.units-old.units,prior:old.units,share:ratio(data.units,units),growth:change(data.units,old.units)};
 }).sort((a,b)=>kind==='hour'?a.key-b.key:kind==='date'?b.key.localeCompare(a.key):b.units-a.units||b.total-a.total);
}
export function heatmap(rows){
 const cells=Array.from({length:7},()=>Array(24).fill(0));
 for(const o of rows)cells[weekday(o)][hour(o)]++;
 return cells;
}
