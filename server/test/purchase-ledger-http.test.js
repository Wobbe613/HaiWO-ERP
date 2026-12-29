import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {once} from 'node:events';
import express from 'express';
import {installPurchaseLedger} from '../src/domain/purchase-ledger.js';
import {createPurchaseLedgerRouter} from '../src/routes/purchase-ledger.js';

test('HTTP ledger creates and edits only the selected platform, rejects stale writes, and persists every Excel field',async()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE purchase_orders(id INTEGER PRIMARY KEY,po_number TEXT UNIQUE,status TEXT,note TEXT,created_at TEXT,updated_at TEXT);
  CREATE TABLE purchase_items(id INTEGER PRIMARY KEY,purchase_order_id INTEGER,platform TEXT,sku TEXT,name TEXT,qty REAL NOT NULL DEFAULT 0,received_qty REAL NOT NULL DEFAULT 0,unit_cost REAL NOT NULL DEFAULT 0);`);
 installPurchaseLedger(db);
 const audits=[],app=express();app.use(express.json());app.use('/api/purchase-ledger',createPurchaseLedgerRouter({db,writeAudit:(...args)=>audits.push(args)}));
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port+'/api/purchase-ledger';
 const request=async(path,method='GET',body)=>{const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};};
 try{
  assert.equal((await request('')).status,400);
  const created=await request('?platform=wb','POST',{platform:'wb',sku:'A208',name:'采购接口测试',qty:20,unit_cost:39.55,progress:'factory_shipped',factory_ship_date:'2026-10-31',warehouse:'俄罗斯仓',domestic_warehouse:'佛山',carton_count:2,tracking_no:'LOCAL-TEST',pack_info:'60×40×50 cm；21 kg'});
  assert.equal(created.status,201);const row=created.data.row;assert.equal(row.amount,791);assert.equal(row.tracking_no,'LOCAL-TEST');
  assert.equal((await request('?platform=ozon')).data.rows.length,0);
  assert.equal((await request('/'+row.id+'?platform=ozon','PUT',{revision:1,qty:40})).status,404);
  const changed=await request('/'+row.id+'?platform=wb','PUT',{revision:1,progress:'in_transit',total_amount:790.5});
  assert.equal(changed.status,200);assert.equal(changed.data.row.amount,790.5);assert.equal(changed.data.row.revision,2);
  assert.equal((await request('/'+row.id+'?platform=wb','PUT',{revision:1,qty:40})).status,409);
  assert.equal((await request('?platform=wb','POST',{platform:'ozon',sku:'bad',qty:1})).status,400);
  assert.equal((await request('?platform=wb')).data.rows[0].progress,'in_transit');assert.equal(audits.length,2);
  const other=await request('?platform=ozon','POST',{sku:'A208',qty:5,unit_cost:10});
  assert.equal((await request('/'+row.id+'?platform=ozon','DELETE',{revision:2})).status,404);
  assert.equal((await request('/'+row.id+'?platform=wb','DELETE',{revision:1})).status,409);
  assert.equal((await request('/'+row.id+'?platform=wb','DELETE',{})).status,409);
  const removed=await request('/'+row.id+'?platform=wb','DELETE',{revision:2});
  assert.equal(removed.status,200);assert.ok(removed.data.row.deleted_at);assert.equal(removed.data.row.revision,3);
  assert.equal((await request('?platform=wb')).data.rows.length,0);
  assert.equal((await request('?platform=wb&deleted=1')).data.rows[0].amount,790.5);
  assert.equal((await request('?platform=ozon')).data.rows[0].id,other.data.row.id);
  assert.equal((await request('/'+row.id+'?platform=wb','PUT',{revision:3,qty:100})).status,404);
  assert.equal((await request('/'+row.id+'/restore?platform=ozon','POST',{revision:3})).status,404);
  assert.equal((await request('/'+row.id+'/restore?platform=wb','POST',{revision:2})).status,409);
  const restored=await request('/'+row.id+'/restore?platform=wb','POST',{revision:3});
  assert.equal(restored.status,200);assert.equal(restored.data.row.deleted_at,null);assert.equal(restored.data.row.revision,4);
  assert.equal(restored.data.row.progress,'in_transit');assert.equal(restored.data.row.tracking_no,'LOCAL-TEST');
  assert.equal((await request('?platform=wb&deleted=1')).data.rows.length,0);
  assert.equal((await request('?platform=wb')).data.rows.length,1);
  assert.equal(audits.filter(a=>a[0]==='purchase_line.delete').length,1);
  assert.equal(audits.filter(a=>a[0]==='purchase_line.restore').length,1);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));db.close();}
});
