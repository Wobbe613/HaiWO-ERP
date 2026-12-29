export const ozonMetrics=[
 {key:'hits_view_search',label:'搜索与类目曝光'}, {key:'hits_view_pdp',label:'商品卡浏览'},
 {key:'hits_tocart',label:'加购次数'}, {key:'ordered_units',label:'下单件数'},
 {key:'revenue',label:'下单金额',money:true}, {key:'delivered_units',label:'送达件数'},
 {key:'cancellations',label:'取消件数'}, {key:'returns',label:'退货件数'},
];
export const basicMetrics=['revenue','ordered_units'];
const shift=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
export function ozonRange(query={},now=new Date()){
 const today=new Date(now.getTime()+10800000).toISOString().slice(0,10),end=String(query.end || today),start=String(query.start || shift(end,-6));
 const valid=d=>/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
 if(!valid(start)||!valid(end))throw new Error('请选择有效日期');
 const days=(Date.parse(end)-Date.parse(start))/86400000+1;if(days<1||days>31||end>today||start<shift(today,-90))throw new Error('请选择近90天内、最多31天的日期');
 return {start,end,pastStart:shift(start,-days),pastEnd:shift(start,-1),days,timeZone:'Europe/Moscow'};
}
export function parseOzonAnalytics(data,metrics,from,to){
 if(!Array.isArray(data?.result?.data))throw new Error('Ozon 分析响应缺少数据');const seen=new Set();
 return data.result.data.map(row=>{
  if(!Array.isArray(row.metrics)||row.metrics.length!==metrics.length){const e=new Error('Ozon 未返回请求的完整分析指标');e.code='METRICS_UNAVAILABLE';throw e;}
  const [sku,day]=row.dimensions || [],id=String(sku?.id || ''),date=String(day?.id || '');
  if(!id||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date)||date<from||date>to||seen.has(id+':'+date))throw new Error('Ozon 分析日期、SKU 或分页记录异常');seen.add(id+':'+date);
  const values=Object.fromEntries(ozonMetrics.map(m=>[m.key,null]));
  metrics.forEach((key,i)=>{const v=row.metrics[i];if(typeof v!=='number'||!Number.isFinite(v))throw new Error('Ozon 分析指标数量无效');values[key]=v;});
  return {sku:id,title:sku?.name || '',date,values};
 });
}
function sum(values,metrics){return Object.fromEntries(ozonMetrics.map(m=>[m.key,metrics.includes(m.key)?values.reduce((n,r)=>n+r[m.key],0):null]));}
export function ozonFunnelReport(raw,catalog,range){
 const available=raw.metrics,rows=new Map(catalog.map(c=>[c.sku || c.pid,{...c,id:c.sku || c.pid,vendorCode:c.offer_id,selected:null,past:null,funnel_reported:false}]));
 const buckets=new Map(),pastBuckets=new Map(),byDay=new Map();
 for(const point of raw.points){
  if(point.date<range.pastStart||point.date>range.end)throw new Error('分析数据与所选日期不一致');
  if(!rows.has(point.sku))rows.set(point.sku,{id:point.sku,sku:point.sku,title:point.title,vendorCode:'',image_url:null,funnel_reported:false});
  const row=rows.get(point.sku);if(point.date>=range.start)row.funnel_reported=true;
  const target=point.date>=range.start?buckets:pastBuckets;
  if(!target.has(point.sku))target.set(point.sku,[]);target.get(point.sku).push(point.values);
  if(!byDay.has(point.date))byDay.set(point.date,[]);byDay.get(point.date).push(point.values);
 }
 // Missing product/day rows are not zero-filled. Totals cover records actually returned by Ozon.
 for(const row of rows.values()){row.selected=buckets.has(row.id)?sum(buckets.get(row.id),available):Object.fromEntries(ozonMetrics.map(m=>[m.key,null]));row.past=pastBuckets.has(row.id)?sum(pastBuckets.get(row.id),available):Object.fromEntries(ozonMetrics.map(m=>[m.key,null]));}
 const days=(from,to)=>{const result=[];for(let date=from;date<=to;date=shift(date,1))result.push({date,values:byDay.has(date)?sum(byDay.get(date),available):Object.fromEntries(ozonMetrics.map(m=>[m.key,null]))});return result;};
 return {range,metrics:ozonMetrics,available_metrics:available,currency:'RUB',rows:[...rows.values()].sort((a,b)=>(b.selected.ordered_units || 0)-(a.selected.ordered_units || 0)),
  summary:sum([...buckets.values()].flat(),available),pastSummary:sum([...pastBuckets.values()].flat(),available),
  currentDays:days(range.start,range.end),pastDays:days(range.pastStart,range.pastEnd),
  limited:available.length<ozonMetrics.length,reported_count:[...rows.values()].filter(r=>r.funnel_reported).length};
}
