import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createInventory} from '../src/domain/local-inventory.js';
import {platformOverview} from '../src/domain/stock-overview.js';

test('FBW refresh only replaces WB platform rows and leaves manual FBS and other warehouses alone', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'haiwo-fbw-'));
  process.env.ERP_DATA_DIR=dir;
  process.env.WB_TOKEN='fixture';
  process.env.WB_ANALYTICS_URL='https://fixture.invalid';
  process.env.ERP_OFFLINE='0';
  let result;
  const paths=[];
  t.mock.method(globalThis,'fetch',async url=>{
    paths.push(url);
    return result===null?new Response(null,{status:204}):Response.json({data:{items:result}});
  });
  let clock=Date.now();
  t.mock.method(Date,'now',()=>clock+=60000);
  const {db}=await import('../src/db.js');
  const local=new DatabaseSync(join(dir,'local-inventory.db'));
  t.after(()=>{db.close();local.close();rmSync(dir,{recursive:true,force:true,maxRetries:4})});
  const {syncWbStocks}=await import('../src/sync/wb-sync.js');
  const {installWbCatalog}=await import('../src/domain/wb-catalog.js');
  installWbCatalog(db);
  const manual=createInventory(local);
  manual.create({sku:'ABC',name:'A',onHand:24,threshold:8,auto:true,links:[{shopId:'wb',sku:'11'}]});
  const saved=manual.list();
  db.exec(`INSERT INTO stocks (platform,nm_id,warehouse_type,stock_key,qty_available)
    VALUES('wb','1','seller_warehouse','wb:nm:1|wb:warehouse:3',123),
      ('ozon','1','ozon_fbo','other',55)`);
  const qty=()=>platformOverview(db,{platform:'wb'})[0]?.total_qty;
  assert.equal(qty(),undefined);
  result=[{nmId:1,chrtId:11,warehouseId:3,quantity:7},{nmId:1,chrtId:12,warehouseId:3,quantity:5}];
  await syncWbStocks();
  assert.equal(qty(),12);
  result=[{nmId:1,chrtId:11,warehouseId:3,quantity:-2}];
  await assert.rejects(syncWbStocks());
  assert.equal(qty(),12);
  result=[{nmId:1,chrtId:11,warehouseId:3,quantity:0}];
  await syncWbStocks();
  assert.equal(qty(),0);
  result=null;
  await syncWbStocks();
  assert.equal(qty(),undefined);
  assert.deepEqual(db.prepare('SELECT qty_available FROM stocks ORDER BY qty_available').all().map(r=>r.qty_available),[55,123]);
  assert.deepEqual(manual.list(),saved);
  assert.deepEqual(paths,Array(4).fill('https://fixture.invalid/api/analytics/v1/stocks-report/wb-warehouses'));
});
