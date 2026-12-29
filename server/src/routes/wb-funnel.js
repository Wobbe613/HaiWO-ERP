import { createWbFunnelSync, funnelExpired } from '../domain/funnel-refresh.js';
import {Router} from 'express';
import {db} from '../db.js';
import {config} from '../config.js';
import {requestJson} from '../connectors/http.js';
import {funnelRange,funnelMetrics,funnelValues,sumFunnel,mergeFunnelCatalog,funnelReportMatches} from '../domain/wb-funnel.js';
import {wbThumbnail} from '../domain/wb-catalog.js';
db.exec('CREATE TABLE IF NOT EXISTS wb_funnel_cache(cache_key TEXT PRIMARY KEY,raw_json TEXT NOT NULL,updated_at TEXT NOT NULL)');
export const wbFunnel=Router();let lastRequest=0;
const key=r=>JSON.stringify(r);
function cached(k){const row=db.prepare('SELECT * FROM wb_funnel_cache WHERE cache_key=?').get(k);return row?JSON.parse(row.raw_json):null;}
function save(k,data){db.prepare('INSERT INTO wb_funnel_cache VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET raw_json=excluded.raw_json,updated_at=excluded.updated_at').run(k,JSON.stringify(data),new Date().toISOString());}
async function post(body){
 const gap=Date.now()-lastRequest;if(gap<20500)await new Promise(resolve=>setTimeout(resolve,20500-gap));lastRequest=Date.now();
 if(!config.wb.token)throw new Error('尚未配置 WB 令牌');
 return requestJson(config.wb.analyticsUrl+'/api/analytics/v3/sales-funnel/products',{method:'POST',headers:{Authorization:config.wb.token,'Content-Type':'application/json'},body,platform:'wb',minRequestGapMs:20500});
}
const { start, states } = createWbFunnelSync({ cached, save, post });

export async function syncWbFunnel() {
 const range = funnelRange(), k = key(range);
 await start(range);
 const state = states.get(k);
 if (state.error) throw new Error(state.error);
 return cached(k).report.products.length;
}

wbFunnel.use((req,res,next)=>req.query.platform==='wb'?next():res.status(403).json({error:'销售漏斗仅属于 WB 工作区'}));
wbFunnel.get('/',(req,res)=>{
 let range;try{range=funnelRange(req.query);}catch(e){return res.status(400).json({error:e.message});}
 const k=key(range);let data=cached(k);if(data && !funnelReportMatches(data.report,range))data=null;const state=states.get(k);
 const needsSync=!data || funnelExpired(range.end,data.synced_at) || funnelExpired(range.pastEnd,data.synced_at) || state?.error || range.days<=7 && (data.currentDays.length!==range.days || data.pastDays.length!==range.days);
 if(needsSync && !state?.running && (!state?.endedAt || Date.now()-state.endedAt>5*60000))start(range);
 const catalog=db.prepare('SELECT nm_id,card_json,active FROM wb_catalog').all().map(row=>{const card=JSON.parse(row.card_json);return {id:row.nm_id,title:card.title || '',vendorCode:card.vendorCode || '',active:Boolean(row.active),image_url:wbThumbnail(card)};});
 const reported=(data?.report.products || []).map(raw=>({platform:'wb',id:String(raw.product.nmId),...raw.product,selected:funnelValues(raw.statistic.selected),past:funnelValues(raw.statistic.past),share:raw.statistic.selected.shareOrderPercent,pastShare:raw.statistic.past.shareOrderPercent}));
 const rows=mergeFunnelCatalog(reported,catalog);
 res.json({platform:'wb',range,rows,reported_count:reported.length,unreported_count:rows.length-reported.length,metrics:funnelMetrics,summary:data?sumFunnel(reported.map(r=>r.selected)):null,pastSummary:data?sumFunnel(reported.map(r=>r.past)):null,currency:data?.report.currency,currentDays:data?.currentDays || [],pastDays:data?.pastDays || [],synced_at:data?.synced_at,state:states.get(k) || {running:false},has_data:!!data});
});
wbFunnel.post('/sync',(req,res)=>{try{const range=funnelRange(req.query);start(range,true);res.status(202).json({ok:true});}catch(e){res.status(400).json({error:e.message});}});
