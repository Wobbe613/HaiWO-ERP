import {mountTools} from './ym-tools.js';
import {yandex,validOffer} from './yandex.js';
import { DatabaseSync } from 'node:sqlite';
import { coverage,checkVariant } from './domain/stock-coverage.js';
import path from 'node:path';
import { config } from './config.js';
import { createRegistry } from './shop-registry.js';
import { createInventory } from './domain/local-inventory.js';
import { createShopPool } from './shop-pool.js';
import { broadcast, watchLocal } from './ws.js';

function catalog(db,platform,query) {
  const results = [];
  const q = String(query || '').toLowerCase().trim();
  function add(id,name,code,size='',extra='') {
    if (!id || ![id,name,code,size,extra].some(v=>String(v||'').toLowerCase().includes(q))) return;
    results.push({sku:String(id),name:name || '',code:code || '',size});
  }
  if (platform==='wb') {
    for (const row of db.prepare('SELECT nm_id,card_json FROM wb_catalog WHERE active=1').iterate()) {
      const card = JSON.parse(row.card_json);
      for(const variant of card.sizes || []) {
        add(variant.chrtID ?? variant.chrtId,card.title,card.vendorCode,variant.techSize,
          [row.nm_id,...(variant.skus||[])].join(' '));
      }
      if(results.length>=60) break;
    }
  } else {
    for(const row of db.prepare('SELECT sku,offer_id,card_json FROM ozon_catalog WHERE active=1').iterate()){
      const card=JSON.parse(row.card_json);
      add(row.sku,card.name || card.title,row.offer_id,'',card.barcodes?.join(' '));
      if(results.length>=60) break;
    }
  }
  return results.slice(0,60);
}

export function mountMultiShop(app) {
  const central = new DatabaseSync(path.join(config.dataDir,'local-inventory.db'));
  central.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000');
  // Runtime credentials may rotate or be cleared on pause. Keep the .env fallback immutable.
  const registry = createRegistry(central,{wb:{...config.wb},ozon:{...config.ozon}});
  const inventory = createInventory(central);
  const pool = createShopPool(registry,inventory);
  watchLocal(pool.onSync);
  const ym=yandex(central,inventory);
  const isYM=id=>typeof id==='string'&&id.startsWith('ym-');
  const lookup=id=>isYM(id)?ym.list().find(s=>s.id===id)||(()=>{throw Object.assign(Error('未知店铺'),{status:404})})():registry.get(id);
  function fail(e,res) {
    const known=Number.isInteger(e.status) && e.status>=400 && e.status<500;
    res.status(known?e.status:500).json({error:known?e.message:'本地操作失败，请检查服务和数据目录后重试'});
  }
  function handler(fn) {
    return async (req,res)=>{try{res.json(await fn(req));}catch(e){fail(e,res);}};
  }
  mountTools(app,central,handler);
  app.get('/api/yandex/:id',handler(req=>ym.data(req.params.id)));
  app.post('/api/yandex/:id/sync',handler(async req=>{await ym.sync(req.params.id);return {ok:true}}));
  app.get('/api/shops',handler(()=>({shops:registry.list().map(shop=>({
    ...pool.info(shop),hasHolds:inventory.hasHolds(shop.id)
  })).concat(ym.list()),ordersMin:config.intervals.orderPollSeconds/60})));
  app.post('/api/shops',handler(async req=>{
    if(req.body?.platform==='yandex')return ym.save(null,req.body);
    const shop=registry.create(req.body);
    await pool.restart(shop);
    broadcast({type:'shops'});
    return pool.info(shop);
  }));
  app.patch('/api/shops/:id',handler(async req=>{
    const {keepHolds,...patch}=req.body||{};
    if(patch.enabled===false && inventory.hasHolds(req.params.id) && keepHolds!==true){
      throw Object.assign(new Error('有未结订单，请刷新后确认保留订单占用再暂停'),{status:409});
    }
    if(isYM(req.params.id))return ym.save(req.params.id,patch);
    const shop=registry.update(req.params.id,patch);
    if('enabled' in patch || patch.token || patch.apiKey) await pool.restart(shop);
    broadcast({type:'shops'});
    return pool.info(shop);
  }));
  app.get('/api/shops/:id/catalog',handler(req=>{
    if(isYM(req.params.id))return {rows:ym.data(req.params.id).offers.filter(o=>[o.sku,o.name].some(v=>String(v||'').toLowerCase().includes(String(req.query.q||'').toLowerCase()))).slice(0,60)};
    const shop=registry.get(req.params.id), source=pool.source(shop);
    if(!source) throw Object.assign(new Error('该店未启动，请检查店铺状态'),{status:409});
    return {rows:catalog(source,shop.platform,req.query.q)};
  }));
  app.get('/api/inventory',handler(()=>({rows:inventory.list(),holds:inventory.holds(),warehouses:inventory.warehouses(),routes:inventory.routes(),pending:inventory.pending(),ordersMin:config.intervals.orderPollSeconds/60})));
  app.get('/api/inventory/coverage',handler(()=>{
    const rows=ym.coverage(),unavailable=[];
    for(const shop of registry.list()){
      if(!shop.enabled||!shop.configured)continue;
      try {
        const source=pool.source(shop);
        if(!source){unavailable.push(shop.id);continue}
        for(const group of coverage(source,shop,inventory))rows.push(group);
      }catch{unavailable.push(shop.id)}
    }
    return {rows:rows.sort((a,b)=>b.orders-a.orders),unavailable};
  }));
  app.post('/api/inventory/stocktake',updateInventory(req=>inventory.stocktake(req.body)));
  app.post('/api/inventory/approve',updateInventory(req=>inventory.approve(req.body)));
  app.get('/api/inventory/assignments',handler(()=>({rows:inventory.openAssignments()})));
  app.post('/api/inventory/assignments/:id',updateInventory(req=>inventory.reassign(Number(req.params.id),req.body)));
  function updateInventory(fn) {
    return handler(req=>{
      const result=fn(req);
      broadcast({type:'data_changed',scope:'inventory'});
      return result;
    });
  }
  app.post('/api/inventory/warehouses',updateInventory(req=>({warehouses:inventory.saveWarehouse(req.body)})));
  app.post('/api/inventory/routes',updateInventory(req=>inventory.saveRoute(lookup(req.body?.shopId).id,req.body)));
  app.post('/api/inventory/tasks/:id',updateInventory(req=>inventory.resolve(Number(req.params.id),req.body)));
  function save(req) {
    if (!Array.isArray(req.body?.links)) throw Object.assign(new Error('请确认店铺关联'),{status:400});
    req.body.auto = req.body.links.length>0;
    for(const link of req.body.links) {
      const shop=lookup(link?.shopId);
      // An existing association survives a pause, including while editing other links.
      if(!shop.enabled && req.params.id && central.prepare('SELECT 1 FROM local_inventory_links WHERE itemId=? AND shopId=? AND sku=?').get(Number(req.params.id),shop.id,String(link.sku))) continue;
      if(isYM(shop.id)){
        if(!shop.enabled||!validOffer(link.sku))throw Object.assign(Error('请选择已启用的 Yandex 店铺并填写商家 SKU'),{status:400});
        continue;
      }
      if(req.body.auto && (!shop.configured || !shop.enabled || !/^[1-9]\d*$/.test(link.sku)))
        throw Object.assign(new Error('自动占用需要启用的店铺和数字平台规格 ID'),{status:400});
      checkVariant(pool.source(shop),shop,link.sku);
    }
    const result=req.params.id ? inventory.edit(Number(req.params.id),req.body) : inventory.create(req.body);
    broadcast({type:'data_changed',scope:'inventory'});
    return result;
  }
  app.post('/api/inventory',handler(save));
  app.put('/api/inventory/:id',handler(save));
  app.post('/api/inventory/:id/moves',handler(req=>{
    const result=inventory.move(Number(req.params.id),req.body);
    broadcast({type:'data_changed',scope:'inventory'});
    return result;
  }));
  app.get('/api/inventory/:id/history',handler(req=>({rows:inventory.history(Number(req.params.id),req.query.warehouseId)})));
  app.use('/api',(req,res,next)=>pool.route(req,res,next).catch(e=>fail(e,res)));
  return pool;
}

