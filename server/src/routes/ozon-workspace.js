import { funnelExpired } from '../domain/funnel-refresh.js';
import {Router} from 'express';
import {db,kvGet} from '../db.js';
import {ozonCatalog,ozonPromotionRows} from '../domain/ozon-workspace.js';
import {platformOverview} from '../domain/stock-overview.js';
import {ozonRange,ozonMetrics,basicMetrics,parseOzonAnalytics,ozonFunnelReport} from '../domain/ozon-funnel.js';
import {fetchAnalyticsPage} from '../connectors/ozon.js';
import {jobStatus} from '../sync/scheduler.js';
export const ozonWorkspace=Router();
ozonWorkspace.use((req,res,next)=>req.query.platform!=='ozon'?res.status(403).json({error:'请在 Ozon 工作区查看'}):next());
const cache=key=>db.prepare('SELECT * FROM ozon_cache WHERE cache_key=?').get(key);
const save=(key,value)=>db.prepare('INSERT INTO ozon_cache VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET raw_json=excluded.raw_json,updated_at=excluded.updated_at').run(key,JSON.stringify(value),new Date().toISOString());
function products(){const stock=new Map(platformOverview(db,{platform:'ozon'}).map(s=>[s.pid,s]));return ozonCatalog(db,{archived:true}).map(c=>({...stock.get(c.pid),...c,stock_reported:stock.get(c.pid)?.stock_reported || false,total_qty:stock.get(c.pid)?.total_qty ?? null}));}
ozonWorkspace.get('/products',(req,res)=>{
 const q=String(req.query.q || '').trim().toLowerCase(),all=products();let rows=all.filter(r=>[r.title,r.alias,r.offer_id,r.sku,r.product_id,...r.barcodes].some(v=>String(v || '').toLowerCase().includes(q)));
 if(req.query.status==='active')rows=rows.filter(r=>r.active);if(req.query.status==='archived')rows=rows.filter(r=>!r.active);
 if(req.query.stock==='available')rows=rows.filter(r=>r.total_qty>0);if(req.query.stock==='zero')rows=rows.filter(r=>r.total_qty===0);if(req.query.stock==='unreported')rows=rows.filter(r=>!r.stock_reported);
 rows.sort((a,b)=>req.query.sort==='stock_desc'?(b.total_qty ?? -1)-(a.total_qty ?? -1):String(b.updated_at).localeCompare(a.updated_at));
 const total=rows.length,page=Math.max(1,Math.floor(Number(req.query.page)||1));if(req.query.export!=='1')rows=rows.slice((page-1)*100,page*100);
 res.json({rows,total,page,pageSize:100,coverage:JSON.parse(kvGet('ozon_catalog_window') || 'null'),sync:jobStatus().find(j=>j.name==='ozon:products')});
});
ozonWorkspace.get('/products/:id',(req,res)=>{
 const row=products().find(p=>p.product_id===req.params.id);if(!row)return res.status(404).json({error:'商品不存在'});
 const warehouses=db.prepare("SELECT warehouse,warehouse_type,qty_full,qty_available,updated_at FROM platform_stocks WHERE platform='ozon' AND nm_id=?").all(row.sku);
 res.json({...row,warehouses});
});
ozonWorkspace.put('/products/:id/local',(req,res)=>{
 if(!db.prepare('SELECT 1 FROM ozon_catalog WHERE product_id=?').get(req.params.id))return res.status(404).json({error:'商品不存在'});
 const {alias='',note='',cost_amount=null,cost_currency='CNY'}=req.body || {};
 if(typeof alias!=='string'||alias.length>100||typeof note!=='string'||note.length>2000||!['CNY','RUB'].includes(cost_currency)||cost_amount!==null&&(typeof cost_amount!=='number'||!Number.isFinite(cost_amount)||cost_amount<0||cost_amount>1e9))return res.status(400).json({error:'请检查别名、成本和备注'});
 db.prepare('INSERT INTO ozon_product_notes VALUES(?,?,?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET alias=excluded.alias,cost_amount=excluded.cost_amount,cost_currency=excluded.cost_currency,note=excluded.note,updated_at=excluded.updated_at').run(req.params.id,alias,cost_amount,cost_currency,note,new Date().toISOString());res.json({ok:true});
});
ozonWorkspace.get('/promotions',(req,res)=>{const entry=cache('promotions');res.json({actions:entry?JSON.parse(entry.raw_json).map(x=>x.action):[],synced_at:entry?.updated_at || null,sync:jobStatus().find(j=>j.name==='ozon:promotions')});});
ozonWorkspace.get('/promotions/:id',(req,res)=>{const entry=cache('promotions'),activity=entry?JSON.parse(entry.raw_json).find(x=>String(x.action.id)===req.params.id):null;if(!activity)return res.status(404).json({error:'活动未同步'});res.json({action:activity.action,rows:ozonPromotionRows(ozonCatalog(db,{archived:true}),activity.joined,activity.candidates),synced_at:entry.updated_at});});

const states=new Map(), pending=new Map();let queue=Promise.resolve();
async function collect(range,metrics){
 const points=[],seen=new Set();for(let offset=0;offset<100000;offset+=1000){
  const data=await fetchAnalyticsPage({date_from:range.pastStart,date_to:range.end,metrics,dimension:['sku','day'],filters:[],sort:[],limit:1000,offset});
  const batch=parseOzonAnalytics(data,metrics,range.pastStart,range.end);for(const point of batch){const key=point.sku+':'+point.date;if(seen.has(key))throw new Error('Ozon 分析分页重复，未保存');seen.add(key);}points.push(...batch);if(batch.length<1000)return {metrics,points};
 }throw new Error('Ozon 分析分页超过限制');
}
function start(range){const key=JSON.stringify(range),prior=states.get(key);if(prior?.running)return prior;const state={running:true,error:'',note:'正在读取 Ozon 分析数据；平台限制请求频率，稍后自动更新'};states.set(key,state);
 queue=queue.catch(()=>{}).then(async()=>{try{let raw;const checked=kvGet('ozon_analytics_basic_only'),limited=checked==='1' || Number(checked)>Date.now()-86400000;if(limited)raw=await collect(range,basicMetrics);else try{raw=await collect(range,ozonMetrics.map(m=>m.key));}catch(e){if(e.code!=='METRICS_UNAVAILABLE' && ![400,403].includes(e.status))throw e;state.note='Ozon 未提供完整漏斗指标，正在读取下单件数与金额';raw=await collect(range,basicMetrics);db.prepare("INSERT INTO kv VALUES('ozon_analytics_basic_only',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(String(Date.now()));}if(checked==='1')db.prepare("UPDATE kv SET v=? WHERE k='ozon_analytics_basic_only'").run(String(Date.now()));save('analytics:'+key,raw);state.note='';}catch(e){state.error=e.message;}finally{state.running=false;state.endedAt=Date.now();pending.delete(key);}});
 pending.set(key, queue);
 return state;
}
export async function syncOzonFunnel() {
 const range = ozonRange(), key = JSON.stringify(range);
 const state = start(range);
 await pending.get(key);
 if (state.error) throw new Error(state.error);
 return JSON.parse(cache('analytics:' + key).raw_json).points.length;
}

ozonWorkspace.get('/funnel',(req,res)=>{try{const range=ozonRange(req.query),key=JSON.stringify(range),entry=cache('analytics:'+key);let state=states.get(key);
 const expired = !entry || funnelExpired(range.end, entry.updated_at);
 if (expired && !state?.running && (!state?.endedAt || Date.now() - state.endedAt > 300000)) state = start(range);
 const report=entry?ozonFunnelReport(JSON.parse(entry.raw_json),ozonCatalog(db),range):{range,metrics:ozonMetrics,rows:[],summary:{},pastSummary:{},currentDays:[],pastDays:[],currency:'RUB'};
 res.json({...report,state:state || {running:false},has_data:Boolean(entry),synced_at:entry?.updated_at || null});
 }catch(e){res.status(400).json({error:e.message});}});
ozonWorkspace.post('/funnel/sync',(req,res)=>{try{res.status(202).json({state:start(ozonRange(req.query))});}catch(e){res.status(400).json({error:e.message});}});
