import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mountTools,financial,stockRows} from '../src/ym-tools.js';
import {replenish,statements,reconcile} from '../../web/src/ym-data.js';
import {timeline} from '../../web/src/ym-report.js';
test('shared purchase stages, optimistic concurrency, remote settings restriction',()=>{
 const db=new DatabaseSync(':memory:'),routes={};
 db.exec('CREATE TABLE ym_stores(id,campaign,business,secret,enabled)');
 const set=(p,fn)=>routes[p]=fn;
 mountTools({get:set,post:set},db,f=>f,{offline:true});
 const save=routes['/api/ym-tools/record'];
 const p=save({body:{type:'purchase',rev:0,qty:5,cost:1.5,sku:'AA',supplier:'Test',note:''}});
 assert.equal(p.purchases.length,1);
 assert.throws(()=>save({body:{type:'stage',rev:0,id:1,status:'已下单'}}),/同事/);
 assert.throws(()=>save({socket:{encrypted:true},body:{type:'settings',rev:1,days:1,safety:1}}),/主机/);
 save({body:{type:'stage',rev:1,id:1,status:'运输中'}});
 assert.equal(routes['/api/ym-tools']().purchases[0].status,'运输中');
 db.close()
});
test('separate refunds, stock fields, per-store currency matching',()=>{
 const r=financial({id:2,currency:'CNY',payments:[{type:'PAYMENT',total:20},{type:'REFUND',total:4}],commissions:[{actual:2}],subsidies:[{operationType:'ACCRUAL',amount:1}]});
 const s={...r,shopId:'a',balance:15};
 assert.equal(s.refund,4);assert.equal(s.fees,2);assert.equal(s.subsidy,1);
 assert.equal(statements([s,{...s,currency:'RUB'}]).length,2);
 assert.equal(reconcile([{shopId:'b',order_id:'2'}],[s],null).length,2);
 assert.equal(stockRows([{warehouseId:2,offers:[{offerId:'A',stocks:[]}]}],[])[0].available,undefined)
});
test('linked items use stock once across shops and subtract open purchases',()=>{
 const orders=['a','b'].map(shopId=>({date:timeline(2)[0],shopId,model:'FBS',items:[{sku:'A',quantity:7}]}));
 const offers=orders.map(o=>({shopId:o.shopId,sku:'A',local:{id:1,sku:'B',available:3}}));
 const rows=replenish(orders,offers,{days:6,safety:1,purchases:[{sku:'B',status:'运输中',qty:4}]},7);
 assert.equal(rows.length,1);assert.equal(rows[0].suggest,7)
});
