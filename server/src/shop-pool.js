import { Worker } from 'node:worker_threads';
import { warehouseCode } from './domain/stock-coverage.js';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { config } from './config.js';
import { db } from './db.js';
import { jobStatus,setPlatformJobs } from './sync/scheduler.js';
import { setRequestsEnabled } from './connectors/http.js';
import { broadcast } from './ws.js';

const orderJob = { wb: 'wb:orders', ozon: 'ozon:postings' };
export function createShopPool(registry, inventory) {
  // Every additional shop owns a separate module graph, sync queue, cache and SQLite file.
  const pool = new Map();
  const issues = new Map();
  function applyDefault(shop){
    const p=shop.platform;
    issues.delete(shop.id);
    let keys;
    if(shop.enabled && shop.configured){
      try { keys=registry.credentials(shop.id); }
      catch { issues.set(shop.id,'无法读取密钥，请在编辑中更新该店铺的密钥'); }
    }
    setRequestsEnabled(p,!!keys);
    setPlatformJobs(p,!!keys);
    Object.assign(config[p],keys || (p==='wb'?{token:''}:{clientId:'',apiKey:''}));
    if(keys)reconcile(shop);
  }
  function reconcile(shop) {
    if(!shop.enabled)return;
    const source = shop.legacy ? db : pool.get(shop.id)?.reader;
    if (!source) return;
    try {
      const since = inventory.since(shop.id);
      if (since != null) {
        const rows = source.prepare(`SELECT order_id, created_at, updated_at,
          CASE WHEN platform='wb' AND json_valid(raw_json) AND json_extract(raw_json,'$.status')='buyout'
            THEN 'sold' ELSE status END AS status,
          fulfillment, canceled_at, delivered_at, products_json, warehouse,
          ${warehouseCode} AS warehouse_code
          FROM erp_orders WHERE platform=? AND (created_at>=? OR created_at IS NULL)
          AND (fulfillment='fbs' OR canceled_at IS NOT NULL OR status IN
            ('cancel','cancelled','canceled','sold','returned','delivered','completed','buyout','rejected','refused'))`)
          .all(shop.platform,new Date(since-86400000).toISOString().slice(0,10));
        if (inventory.reconcile(shop.id,shop.platform,rows))
          broadcast({type:'data_changed',scope:'inventory'});
      }
      issues.delete(shop.id);
    } catch {
      issues.set(shop.id, '订单与自管库存核对失败，请检查库存流水');
    }
  }
  function onSync(msg) {
    if (msg.type !== 'sync' || !msg.ok) return;
    const platform = msg.job.split(':')[0];
    if (orderJob[platform] === msg.job) reconcile(registry.get(platform));
  }
  function start(shop) {
    if (shop.legacy || !shop.enabled || pool.has(shop.id)) return;
    const dir = path.join(config.dataDir,'shops',shop.id);
    const state = {secret:randomUUID(),port:null,reader:null,status:null};
    pool.set(shop.id,state);
    const failed = () => {
      if (pool.get(shop.id) !== state) return;
      state.port = null;
      state.reader?.close();
      state.reader = null;
      issues.set(shop.id,'店铺服务未能运行，请检查凭证或暂停后重新启用');
    };
    try {
      const worker = new Worker(new URL('./index.js',import.meta.url),{
        workerData:{dir,platform:shop.platform,credentials:registry.credentials(shop.id),secret:state.secret}
      });
      state.worker = worker;
      worker.on('error',failed);
      worker.on('exit',failed);
      worker.on('message',msg=>{
        if (pool.get(shop.id) !== state) return;
        if (msg.port) {
          try {
            state.reader = new DatabaseSync(path.join(dir,'erp.db'),{readOnly:true});
            state.port = msg.port;
            reconcile(shop);
            broadcast({type:'shops'});
          } catch { failed(); }
          return;
        }
        if (msg.type === 'sync' && msg.job === orderJob[shop.platform]) {
          state.status = {lastSuccessAt:msg.ok ? new Date().toISOString() : state.status?.lastSuccessAt,
            lastError: msg.ok ? null : msg.rateLimited ? '平台限流' : '订单同步异常', running:false};
          if (msg.ok) reconcile(shop);
        }
        broadcast({...msg,shopId:shop.id});
      });
    } catch { failed(); }
  }
  async function restart(shop) {
    if(shop.legacy)return applyDefault(shop);
    const old = pool.get(shop.id);
    if (old) {
      pool.delete(shop.id);
      old.reader?.close();
      await old.worker?.terminate();
    }
    issues.delete(shop.id);
    if (!pool.has(shop.id)) start(registry.get(shop.id));
  }
  function info(shop) {
    const state = pool.get(shop.id);
    const job = shop.legacy ? jobStatus().find(j => j.name === orderJob[shop.platform]) : state?.status;
    const limited=/429|限流/.test(job?.lastError||'');
    return {...shop, ready:shop.enabled && (shop.legacy || Boolean(state?.port)), issue:issues.get(shop.id),
      orderStatus:job ? {lastSuccessAt:job.lastSuccessAt,running:job.running,lastError:job.lastError?(limited?'平台限流':'订单同步异常'):null} : null};
  }
  async function route(req,res,next) {
    const id = req.get('X-ERP-Shop');
    if (!id) {
      const p=req.query.platform;
      if(['wb','ozon'].includes(p)&&!registry.get(p).enabled)return res.status(409).json({error:'该店铺已暂停'});
      return next();
    }
    const shop = registry.get(id);
    if (req.query.platform !== shop.platform || !shop.enabled)
      return res.status(409).json({error:'店铺已停用或与当前平台不符，请重新选择'});
    if (shop.legacy) return next();
    const state = pool.get(id);
    if (!state?.port) return res.status(503).json({error:issues.get(id) || '正在启动店铺，请稍后刷新'});
    try {
      const url = new URL('http://127.0.0.1:' + state.port);
      const [pathname,...query] = req.originalUrl.split('?');
      url.pathname = pathname;
      url.search = query.join('?');
      if (!url.pathname.startsWith('/api/')) throw new Error();
      const response = await fetch(url,{
        method:req.method,redirect:'error',
        headers:{'X-ERP-Internal':state.secret,'Content-Type':'application/json'},
        body:['GET','HEAD'].includes(req.method)?undefined:JSON.stringify(req.body),
        signal:AbortSignal.timeout(240000)
      });
      if (state !== pool.get(id)) throw new Error();
      res.status(response.status).type('application/json').send(await response.text());
    } catch { res.status(503).json({error:'该店铺请求未完成，请刷新核对后再操作'}); }
  }
  return {
    info,restart,onSync,route,
    source:shop=>shop.legacy ? db : pool.get(shop.id)?.reader,
    startAll() { for(const shop of registry.list()) shop.legacy ? applyDefault(shop) : start(shop); }
  };
}

