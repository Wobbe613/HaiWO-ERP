const dateFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'});
export const day=value=>dateFormat.format(new Date(value));
export const timeline=(count,now=Date.now())=>Array.from({length:count},(_,i)=>day(now-(count-1-i)*86400000));
export const active=o=>o.status!=='CANCELLED';
export const quantity=o=>o.items.reduce((n,i)=>n+i.quantity,0);
export const num=n=>n.toLocaleString('zh-CN',{maximumFractionDigits:2});
export const money=o=>o.payment==null?'—':num(+o.payment)+' '+(o.currency||'原币未知');
export function summary(rows){
 const valid=rows.filter(active), sums=new Map();
 let missing=0;
 for(const o of valid){
   if(!o.currency||o.payment==null||!Number.isFinite(+o.payment)){missing++;continue}
   sums.set(o.currency,(sums.get(o.currency)||0)+Math.round(o.payment*100));
 }
 const cancelled=rows.length-valid.length;
 return {total:rows.length,valid:valid.length,cancelled,missing,
   rate:rows.length?(100*cancelled/rows.length).toFixed(1)+'%':'—',
   units:valid.reduce((n,o)=>n+quantity(o),0),
   amount:[...sums].map(([c,v])=>num(v/100)+' '+c).join(' / ')||'—',
   processing:valid.filter(o=>o.status==='PROCESSING').length,
   delivered:valid.filter(o=>o.status==='DELIVERED').length};
}
export function sales(rows,byShop=false){
 const totals=new Map();
 for(const o of rows.filter(active))for(const i of o.items){
   const key=byShop?o.shopId+':'+i.sku:i.sku;
   totals.set(key,(totals.get(key)||0)+i.quantity)
 }
 return totals;
}
export function csv(rows){
 const field=value=>{
   let s=String(value??'');
   if(/^[\s]*[=+@-]/.test(s)||/^\d{15,}$/.test(s))s="'"+s;
   return '"'+s.replaceAll('"','""')+'"';
 };
 return '\ufeff'+rows.map(row=>row.map(field).join(',')).join('\r\n');
}
