import {cloudRequest} from './codespace.js';
import {workerData,parentPort} from 'node:worker_threads';
import {mountThumbnails} from './thumbnail-cache.js';
import {mountMultiShop} from './multishop.js';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { config, credsStatus } from './config.js';
import { attachWs,broadcast } from './ws.js';
import { office } from './office.js';
import { registerJob, startAll } from './sync/scheduler.js';
import { syncWbSales, syncWbStocks, syncWbOrders, syncWbFinance, syncWbProducts, syncWbPromotions } from './sync/wb-sync.js';
import { syncOzonPostings, syncOzonFinance, syncOzonProducts, syncOzonPromotions } from './sync/ozon-sync.js';
import { fetchBocRates } from './connectors/boc-rates.js';
import { api } from './routes/api.js';
import { syncWbFunnel } from './routes/wb-funnel.js';
import { syncOzonFunnel } from './routes/ozon-workspace.js';
import './db.js'; // 初始化建表

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use('/api',(req,res,next)=>{
  res.set('Cache-Control','no-store');
  if (parentPort) {
    if(req.get('X-ERP-Internal')!==workerData.secret || req.query.platform!==workerData.platform)
      return res.status(403).json({error:'店铺不匹配'});
  } else {
    const host=req.get('host'), origin=req.get('origin');
    if(!['GET','HEAD'].includes(req.method)&&/^\/(purchase-ledger|prices|purchase-orders|settings|wb\/products|ozon\/products)(\/|$)/.test(req.path)){
      res.once('finish',()=>{if(res.statusCode<300)broadcast({type:'office-edit',shopId:req.get('X-ERP-Shop')||req.query.platform,client:req.get('X-Haiwo-Client')})});
    }
    if (!cloudRequest(host,origin,config.port) && (!['127.0.0.1:'+config.port,'localhost:'+config.port].includes(host) ||
      (origin && origin!=='http://'+host && !['http://127.0.0.1:5173','http://localhost:5173'].includes(origin))))
      return res.status(403).json({error:'只接受本机工作台请求'});
    if (!['HEAD','GET'].includes(req.method) && !req.is('application/json') && Number(req.get('content-length') || 0)>0)
      return res.status(415).json({error:'请使用 JSON 请求'});
  }
  next();
});
app.use(express.json({ limit: '5mb' }));
app.use((err,req,res,next)=>res.status(400).json({error:'请检查提交的格式或大小'}));
if(!parentPort && process.env.ERP_OFFLINE!=='1')mountThumbnails(app,config.dataDir);
const pool = parentPort ? null : mountMultiShop(app);
app.use('/api', api);

// 托管前端构建产物（SPA 回退到 index.html）
const distDir = path.join(__dirname, '..', '..', 'web', 'dist');
if (!parentPort && fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(distDir, 'index.html')));
}

const server = http.createServer(app);
if (!parentPort) attachWs(server,process.env.CODESPACES==='true' ? ({origin,req})=>cloudRequest(req.headers.host,origin,config.port) : undefined);

// Only seller orders affect the local inventory ledger. FBW is polled separately per WB shop.
const accounts = credsStatus();
if (!parentPort || accounts.wb.hasToken) registerJob('wb:stocks', syncWbStocks, config.intervals.stocksMin);
if (!parentPort || accounts.wb.hasToken) registerJob('wb:sales', syncWbSales, config.intervals.ordersMin);
if (!parentPort || accounts.wb.hasToken) registerJob('wb:orders', syncWbOrders, config.intervals.orderPollSeconds / 60);
if (!parentPort || accounts.wb.hasToken) registerJob('wb:products', syncWbProducts, 60);
if (!parentPort || accounts.wb.hasToken) registerJob('wb:promotions', syncWbPromotions, 30);
if (!parentPort || accounts.wb.hasToken) registerJob('wb:finance', syncWbFinance, config.intervals.financeMin);
if (!parentPort || (accounts.ozon.hasClientId && accounts.ozon.hasApiKey)) registerJob('ozon:postings', syncOzonPostings, config.intervals.orderPollSeconds / 60);
if (!parentPort || (accounts.ozon.hasClientId && accounts.ozon.hasApiKey)) registerJob('ozon:products', syncOzonProducts, 60);
if (!parentPort || (accounts.ozon.hasClientId && accounts.ozon.hasApiKey)) registerJob('ozon:promotions', syncOzonPromotions, 30);
if (!parentPort || (accounts.ozon.hasClientId && accounts.ozon.hasApiKey)) registerJob('ozon:finance', syncOzonFinance, config.intervals.financeMin);
registerJob('rates:boc', fetchBocRates, config.intervals.ratesMin);

// Keep the default seven-day reports available even with the sales tab closed.

if (!parentPort || accounts.wb.hasToken) registerJob('wb:funnel', syncWbFunnel, 10);
if (!parentPort || (accounts.ozon.hasClientId && accounts.ozon.hasApiKey)) registerJob('ozon:funnel', syncOzonFunnel, 10);

server.listen(parentPort ? 0 : config.port, '127.0.0.1', () => {
  parentPort?.postMessage({port:server.address().port});
  pool?.startAll();
  if (process.env.ERP_OFFLINE === '1') return;
  if (parentPort) return startAll();
  try{office(app,path.join(config.dataDir,'office'),config.port,distDir)}catch(e){console.error('Office HTTPS not started:',e.code||e.message)}
  const c = credsStatus();
  console.log(`\n  Haiwo ERP 已启动: http://127.0.0.1:${config.port}`);
  console.log(`  凭证: WB ${c.wb.hasToken ? '✓' : '✗'} | Ozon ${c.ozon.hasClientId && c.ozon.hasApiKey ? '✓' : '✗（缺数字 Client-Id）'}`);
  console.log(`  采集频率: 订单 ${config.intervals.orderPollSeconds} 秒 / FBW 每 ${config.intervals.stocksMin * 60} 秒 / FBS 本地管理 / 财务 ${config.intervals.financeMin} 分钟\n`);
  startAll();
});
