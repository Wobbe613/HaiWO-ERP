const day=86400000;
export const funnelMetrics=[['exposure','曝光量'],['openCount','商品浏览量'],['ctr','CTR'],['cartCount','加购件数'],['cartRate','加购转化率'],['addToWishlist','收藏次数'],['orderCount','下单件数'],['orderRate','下单转化率'],['buyoutCount','买断件数'],['orderSum','下单金额'],['buyoutSum','买断金额'],['cancelCount','取消与退货件数']].map(([key,label])=>({key,label,percent:['ctr','cartRate','orderRate'].includes(key),money:key.endsWith('Sum')}));
export function funnelRange(query={},now=new Date()){
 const today=new Date(now.getTime()+3*3600000).toISOString().slice(0,10),end=query.end || today,start=query.start || new Date(Date.parse(end)-6*day).toISOString().slice(0,10);
 for(const date of [start,end])if(!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date)throw new Error('请选择有效日期');
 const days=(Date.parse(end)-Date.parse(start))/day+1;if(days<1 || days>31 || end>today || start<new Date(Date.parse(today)-364*day).toISOString().slice(0,10))throw new Error('请选择最近一年内、最多31天的日期范围');
 const pastEnd=query.pastEnd || new Date(Date.parse(start)-day).toISOString().slice(0,10),pastStart=query.pastStart || new Date(Date.parse(start)-days*day).toISOString().slice(0,10);
 for(const d of [pastStart,pastEnd])if(!/^\d{4}-\d{2}-\d{2}$/.test(d) || !Number.isFinite(Date.parse(d)) || new Date(d).toISOString().slice(0,10)!==d)throw new Error('对比日期无效');
 if((Date.parse(pastEnd)-Date.parse(pastStart))/day+1!==days || pastEnd>today || pastStart<new Date(Date.parse(today)-364*day).toISOString().slice(0,10))throw new Error('对比周期须等长且在最近一年内');
 return {start,end,pastStart,pastEnd,days,skipDeleted:query.skipDeleted==='1'};
}
const num=v=>typeof v==='number' && Number.isFinite(v)?v:null;
export function funnelReportMatches(report,range){
 return Array.isArray(report?.products) && report.products.every(row=>row.statistic?.selected?.period?.start===range.start && row.statistic.selected.period.end===range.end
  && row.statistic?.past?.period?.start===range.pastStart && row.statistic.past.period.end===range.pastEnd);
}
export function funnelValues(raw={}){
 return Object.fromEntries(funnelMetrics.map(({key})=>[key,key==='cartRate'?num(raw.conversions?.addToCartPercent):key==='orderRate'?num(raw.conversions?.cartToOrderPercent):num(raw[key])]));
}
export function sumFunnel(rows){
 const result={};for(const {key} of funnelMetrics){const values=rows.map(r=>r[key]);result[key]=!values.length || values.some(v=>v==null)?null:values.reduce((a,b)=>a+b,0);}
 result.cartRate=result.openCount>0 && result.cartCount!=null?Math.round(result.cartCount/result.openCount*100):null;
 result.orderRate=result.cartCount>0 && result.orderCount!=null?Math.round(result.orderCount/result.cartCount*100):null;
 result.exposure=null;result.ctr=null;return result;
}
export function mergeFunnelCatalog(reported,catalog){
 const metadata=new Map(catalog.map(row=>[row.id,row]));
 const rows=reported.map(row=>({...row,image_url:metadata.get(row.id)?.image_url || row.image_url || null,funnel_reported:true}));
 const seen=new Set(rows.map(row=>row.id));
 for(const card of catalog)if(card.active && !seen.has(card.id)){
  rows.push({...card,platform:'wb',selected:funnelValues(),past:funnelValues(),share:null,pastShare:null,funnel_reported:false});
 }
 return rows;
}
export async function collectFunnel(request,range){
 const rows=[],seen=new Set();let currency;
 for(let offset=0;offset<100000;offset+=1000){
  const d=await request({selectedPeriod:{start:range.start,end:range.end},pastPeriod:{start:range.pastStart,end:range.pastEnd},nmIds:[],brandNames:[],subjectIds:[],tagIds:[],skipDeletedNm:range.skipDeleted,orderBy:{field:'orderCount',mode:'desc'},limit:1000,offset});
  if(!Array.isArray(d?.data?.products) || !d.data.currency)throw new Error('WB 漏斗响应不完整，保留上次数据');
  if(currency && currency!==d.data.currency)throw new Error('WB 漏斗分页币种不一致');currency=d.data.currency;
  for(const r of d.data.products){const id=String(r.product?.nmId || '');if(!id || seen.has(id) || !r.statistic?.selected || !r.statistic?.past)throw new Error('WB 漏斗商品分页异常');seen.add(id);rows.push(r);}
  if(!funnelReportMatches({products:d.data.products},range))throw new Error('WB 返回的漏斗日期与请求不一致，保留上次正确周期数据');
  if(d.data.products.length<1000)return {products:rows,currency};
 }throw new Error('WB 漏斗分页超过上限');
}
