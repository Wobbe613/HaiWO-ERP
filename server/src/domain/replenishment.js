import { moscowDay } from './moscow.js';
import { platformOverview } from './stock-overview.js';

const DAY=86400000;
const truthy=value=>value===true || value===1 || value==='1' || value==='true';
const excluded=value=>/cancel|return|reject|not_accepted/i.test(String(value || ''));
const inTransit=new Set(['shipped','in_transit','partially_received','partial_received','receiving']);
const key=(platform,id)=>platform+':'+String(id);
const shift=(day,days)=>new Date(Date.parse(day+'T00:00:00Z')+days*DAY).toISOString().slice(0,10);
export function replenishmentWindow(now=new Date()){
  const today=moscowDay(now.toISOString());
  return {start:shift(today,-7),end:shift(today,-1),days:7,timeZone:'Europe/Moscow',lead_days:35,weeks:5,risk_days:90};
}

/** Orders measure demand in pieces; no sales rows or safety-stock settings enter this rule. */
export function calculateReplenishment({products,orders,purchases=[],range=replenishmentWindow(),ordersComplete={}}){
  const rows=new Map(products.map(product=>[key(product.platform,product.pid),{...product,weekly_units:0,order_ids:new Set(),inbound:0,order_data_incomplete:false}]));
  const identifiers=new Map();
  function index(row){
    for(const id of [row.pid,row.offer_id,...(row.barcodes || []),...(row.variant_ids || [])].filter(Boolean)){
      const alias=key(row.platform,id),previous=identifiers.get(alias);
      identifiers.set(alias,identifiers.has(alias) && previous!==key(row.platform,row.pid)?null:key(row.platform,row.pid));
    }
  }
  for(const row of rows.values())index(row);
  function resolve(platform,item){
    const primary=platform==='wb'?(item.nmId ?? item.nmID ?? item.nm_id):item.sku;
    if(primary!=null && rows.has(key(platform,primary)))return rows.get(key(platform,primary));
    if(primary!=null && platform==='wb')return null;
    for(const id of [primary,item.offer_id,item.vendor_code,item.supplierArticle,item.sku,item.chrtId,item.chrtID].filter(Boolean)){
      const match=identifiers.get(key(platform,id));if(match && rows.has(match))return rows.get(match);
    }
    return null;
  }
  const latest=new Map();
  for(const order of orders){
    const id=key(order.platform,order.order_id),previous=latest.get(id);
    if(!previous || (Date.parse(order.updated_at || order.created_at)||0)>=(Date.parse(previous.updated_at || previous.created_at)||0))latest.set(id,order);
  }
  let invalid_orders=0,unmatched_inbound=0;
  const invalidByPlatform={};
  function invalid(platform){invalid_orders++;invalidByPlatform[platform]=(invalidByPlatform[platform] || 0)+1;}
  for(const order of latest.values()){
    const day=moscowDay(order.created_at);
    if(!day || day<range.start || day>range.end || order.canceled_at || excluded(order.status))continue;
    let items;try{items=JSON.parse(order.products_json);}catch{invalid(order.platform);continue;}
    if(!Array.isArray(items) || !items.length){invalid(order.platform);continue;}
    for(const item of items){
      if(!item || typeof item!=='object'){invalid(order.platform);continue;}
      if(truthy(item.isCancel) || truthy(item.is_cancel) || truthy(item.isReturn) || excluded(item.status))continue;
      let row=resolve(order.platform,item);
      if(!row){
        const pid=order.platform==='wb'?(item.nmId ?? item.nmID ?? item.nm_id ?? item.sku ?? item.offer_id):(item.sku ?? item.offer_id);
        if(pid==null || String(pid).trim()===''){invalid(order.platform);continue;}
        row={platform:order.platform,pid:String(pid),name:item.name || '',offer_id:item.offer_id || '',image_url:null,
          stock_reported:false,total_qty:null,weekly_units:0,order_ids:new Set(),inbound:0,order_data_incomplete:false};
        rows.set(key(row.platform,row.pid),row);index(row);
      }
      const rawQty=item.quantity ?? item.qty ?? 1,qty=Number(rawQty);
      if(!['number','string'].includes(typeof rawQty) || !Number.isSafeInteger(qty) || qty<=0){row.order_data_incomplete=true;invalid(order.platform);continue;}
      row.weekly_units+=qty;row.order_ids.add(String(order.order_id));
    }
  }
  for(const item of purchases){
    if(!inTransit.has(String(item.status).toLowerCase()))continue;
    const row=resolve(item.platform,{offer_id:item.sku});
    if(!row){unmatched_inbound++;continue;}
    const qty=Number(item.qty),received=Number(item.received_qty ?? 0);
    if(Number.isFinite(qty) && qty>=0 && Number.isFinite(received) && received>=0)row.inbound+=Math.max(0,qty-received);
  }
  const result=[...rows.values()].map(row=>{
    const complete=ordersComplete[row.platform]!==false && !row.order_data_incomplete && !invalidByPlatform[row.platform];
    const units=complete?row.weekly_units:null;
    const available=row.stock_reported && typeof row.total_qty==='number' && Number.isFinite(row.total_qty)?row.total_qty:null;
    const minimum=units==null?null:Math.ceil(units*range.weeks);
    const coverage=units>0 && available!=null?available*range.days/units:null;
    const risk=!complete?'orders_unknown':available==null?'stock_unknown':units===0?(available>0?'no_orders':'no_demand'):coverage>range.risk_days?'slow':'normal';
    return {...row,order_ids:undefined,variant_ids:undefined,weekly_orders:complete?row.order_ids.size:null,weekly_units:units,
      available,minimum_qty:minimum,suggested_qty:minimum==null || available==null?null:Math.ceil(Math.max(0,minimum-available-row.inbound)),
      coverage_days:coverage==null?null:Math.ceil(coverage*10)/10,risk,
      risk_warning:risk==='slow' || risk==='no_orders'};
  });
  result.sort((a,b)=>(b.suggested_qty || 0)-(a.suggested_qty || 0) || Number(b.risk_warning)-Number(a.risk_warning)
    || String(a.offer_id || a.pid).localeCompare(String(b.offer_id || b.pid)));
  return {range,rows:result,invalid_orders,unmatched_inbound,
    summary:{products:result.length,needs_restock:result.filter(r=>r.suggested_qty>0).length,
      suggested_qty:result.reduce((sum,r)=>sum+(r.suggested_qty || 0),0),risk_count:result.filter(r=>r.risk_warning).length,
      unknown_stock:result.filter(r=>r.available==null).length}};
}

export function replenishmentOverview(db,platform,now=new Date()){
  const range=replenishmentWindow(now),products=platformOverview(db,{platform});
  if(platform!=='ozon'){
    const variants=new Map(db.prepare('SELECT nm_id,card_json FROM wb_catalog WHERE active=1').all()
      .map(record=>[record.nm_id,(JSON.parse(record.card_json).sizes || []).map(size=>size.chrtID).filter(Boolean)]));
    for(const product of products)if(product.platform==='wb')product.variant_ids=variants.get(product.pid) || [];
  }
  const orders=db.prepare(`SELECT platform,order_id,status,canceled_at,created_at,updated_at,products_json FROM erp_orders
    WHERE fulfillment='fbo' AND (? IS NULL OR platform=?) AND substr(created_at,1,10)>=? AND substr(created_at,1,10)<=?`)
    .all(platform || null,platform || null,shift(range.start,-1),shift(range.end,1));
  const purchases=db.prepare(`SELECT i.platform,COALESCE(NULLIF(i.product_id,''),i.sku) sku,i.qty,i.received_qty,COALESCE(i.progress,p.status) status FROM purchase_items i
    JOIN purchase_orders p ON p.id=i.purchase_order_id WHERE i.deleted_at IS NULL AND (? IS NULL OR i.platform=?)`).all(platform || null,platform || null);
  let coverage=null;try{coverage=JSON.parse(db.prepare("SELECT v FROM kv WHERE k='wb_live_orders_window'").get()?.v || 'null');}catch{}
  let ozonCoverage=null;try{ozonCoverage=JSON.parse(db.prepare("SELECT v FROM kv WHERE k='ozon_postings_window'").get()?.v || 'null');}catch{}
  const ordersComplete={wb:Boolean(coverage?.dateFrom<=range.start && coverage?.dateTo>=range.end),ozon:Boolean(ozonCoverage?.dateFrom<=range.start && ozonCoverage?.dateTo>=range.end)};
  const result=calculateReplenishment({products,orders,purchases,range,ordersComplete});
  return {...result,orders_complete:platform?ordersComplete[platform]!==false:null,order_coverage:platform==='ozon'?ozonCoverage:coverage,
    method:'近7个完整自然日有效订单件数 × 5；最低补货量 = max(0, 五周最低备货量 − 已返回库存 − 台账在途)；库存预计售完天数 > 90 天预警'};
}
