import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createInventory} from '../src/domain/local-inventory.js';
import {coverage,checkVariant} from '../src/domain/stock-coverage.js';

test('count sheet is atomic across SKUs and preserves other warehouses and per-shop holds',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const inv=createInventory(db);
  const a=inv.create({sku:'A',name:'item',onHand:6,auto:true,links:['s','t'].map(shopId=>({shopId,sku:'12'}))});
  const b=inv.create({sku:'B',name:'other',onHand:4});
  inv.saveWarehouse({name:'north'});
  inv.move(a.id,{revision:1,warehouseId:2,type:'in',quantity:8});
  const line=(id,revision,quantity)=>({id,revision,quantity});
  const count=(...lines)=>inv.stocktake({lines,warehouseId:1});
  const stamp=new Date(Date.now()+30000).toISOString();
  for(const shop of ['s','t'])inv.reconcile(shop,'wb',[{order_id:'1',created_at:stamp,updated_at:stamp,
    status:'new',warehouse:'默认海外仓',fulfillment:'fbs',products_json:'[{"chrtId":"12","quantity":2}]'}]);
  inv.approve({lines:inv.pending()});
  const first=line(b.id,1,9);
  assert.throws(()=>count(first,line(a.id,2,0)),/已变动/);
  assert.throws(()=>count(first,first),/重复/);
  assert.throws(()=>count(first,line(a.id,4,-1)),/整数/);
  assert.equal(inv.history(b.id).length,1);
  assert.equal(count(first,line(a.id,4,2)).changed,2);
  const r=inv.list().find(i=>i.sku==='A');
  assert.deepEqual(r.bins.map(b=>b.available),[-2,8]);
  assert.deepEqual([r.onHand,r.reserved,r.available],[10,4,6]);
  assert.deepEqual(inv.holds().map(h=>[h.shopId,h.qty]).sort(),[['s',2],['t',2]]);
});

test('checks actual warehouse code, distinct shops, missing variant, FBW exclusion and card ID',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const inv=createInventory(db);
  db.exec(`create table erp_orders(platform,warehouse,fulfillment,created_at,products_json,raw_json);
    create table wb_catalog(nm_id TEXT,card_json);
    insert into wb_catalog values('123','{"sizes":[{"chrtID":456}]}');
    insert into erp_orders values
      ('wb','source','fbs',datetime('now'),'[{"chrtID":456,"offer_id":"ABC"},{"chrtID":456,"offer_id":"ABC"}]','{"warehouseId":99}'),
      ('wb','source','fbs',datetime('now'),'[{"nmId":123}]','{}'),
      ('wb','source','fbw',datetime('now'),'[]','{}'),
      ('wb','source','fbs',datetime('now','-35 days'),'[]','{}');`);
  const shop={id:'s',platform:'wb'};
  inv.saveRoute('s',{warehouseId:1,source:'99'});
  const rows=coverage(db,shop,inv);
  assert.equal(rows.length,2);
  assert.equal(rows.find(r=>!r.sku).warehouseId,null);
  assert.equal(rows.find(r=>r.sku==='456').warehouseId,1);
  assert.equal(rows.find(r=>r.sku==='456').orders,1);
  assert.ok(coverage(db,{...shop,id:'x'},inv).every(r=>r.warehouseId===null));
  assert.throws(()=>checkVariant(db,shop,'123'),/456/);
  checkVariant(db,shop,'456');
});
