import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';
import {installOzonWorkspace,saveOzonCatalog,ozonCatalog,ozonStockRows,replaceOzonStocks,ozonPromotionRows} from '../src/domain/ozon-workspace.js';
import {stockOverview} from '../src/domain/stock-overview.js';import {calculateReplenishment,replenishmentWindow} from '../src/domain/replenishment.js';
import {ozonRange,parseOzonAnalytics,ozonFunnelReport,basicMetrics} from '../src/domain/ozon-funnel.js';
import {isCancelledStatus} from '../src/domain/normalization.js';
test('Ozon default cancellation metadata does not turn delivering or delivered orders into cancelled orders',()=>{
 const cancellation={cancel_reason_id:0,cancel_reason:'',cancellation_type:'',cancelled_after_ship:false};
 assert.equal(isCancelledStatus('delivering',{cancellation}),false);assert.equal(isCancelledStatus('delivered',{cancellation}),false);
 assert.equal(isCancelledStatus('cancelled',{cancellation}),true);assert.equal(isCancelledStatus('delivering',{cancellation:{cancel_reason_id:79}}),true);
 assert.equal(isCancelledStatus('delivered',{is_cancel:'false'}),false);
});
function fixture(){const db=new DatabaseSync(':memory:');installOzonWorkspace(db);db.exec(`CREATE TABLE stocks(platform,nm_id,sku,offer_id,name,brand,warehouse_type,warehouse,qty_available,updated_at);CREATE TABLE products(platform,external_id,title,brand,offer_id,image_url);`);saveOzonCatalog(db,[{id:101,sku:9001,offer_id:'TOY',name:'Ozon toy',primary_image:['https://example.com/toy.jpg']},{id:102,sku:9002,offer_id:'NO-STOCK',name:'No stock record'}],[{product_id:101,price:{price:30,currency_code:'RUB'}}]);return db;}
test('Ozon inventory uses SKU, separates FBO/FBS and subtracts reserved units',()=>{
 const rows=ozonStockRows([{product_id:101,offer_id:'TOY',stocks:[{sku:9001,type:'fbo',present:20,reserved:3},{sku:9001,type:'fbs',present:10,reserved:2}]}]);
 assert.equal(rows.length,2);assert.equal(rows[0].nm_id,'9001');assert.notEqual(rows[0].warehouse_id,rows[1].warehouse_id);assert.equal(rows[0].qty_available,17);assert.equal(rows[1].qty_available,8);
 assert.throws(()=>ozonStockRows([{product_id:101,stocks:[{sku:9001,type:'fbs',present:5}]}]),/缺失/);
});
test('Ozon full snapshot replacement rolls back on failure and never deletes WB rows',()=>{
 const db=new DatabaseSync(':memory:');db.exec("CREATE TABLE stocks(platform,qty);INSERT INTO stocks VALUES('wb',4),('ozon',99)");
 assert.throws(()=>replaceOzonStocks(db,[{}],()=>{throw Error('write failed')}));assert.equal(db.prepare("SELECT qty FROM stocks WHERE platform='ozon'").get().qty,99);
 replaceOzonStocks(db,[{qty:3},{qty:6}],r=>db.prepare("INSERT INTO stocks VALUES('ozon',?)").run(r.qty));
 assert.equal(db.prepare("SELECT SUM(qty) n FROM stocks WHERE platform='ozon'").get().n,9);assert.equal(db.prepare("SELECT qty FROM stocks WHERE platform='wb'").get().qty,4);db.close();
});
test('all active Ozon catalog products remain in stock overview, without manufacturing zero stock',()=>{
 const db=fixture();db.exec("INSERT INTO stocks VALUES('ozon','9001','9001','TOY',NULL,NULL,'ozon_fbo','FBO',17,'2026-11-02'),('ozon','9001','9001','TOY',NULL,NULL,'ozon_fbs','FBS',8,'2026-11-02'),('wb','9001',NULL,'WB-TOY','WB title',NULL,'seller_warehouse','WB',99,'2026-11-02')");
 const rows=stockOverview(db,{platform:'ozon'});assert.equal(rows.length,2);const toy=rows.find(r=>r.pid==='9001');assert.equal(toy.name,'Ozon toy');assert.equal(toy.image_url,'https://example.com/toy.jpg');assert.equal(toy.total_qty,25);assert.equal(toy.fbo_qty,17);assert.equal(toy.fbs_qty,8);
 assert.equal(rows.find(r=>r.pid==='9002').total_qty,null);assert.equal(rows.find(r=>r.pid==='9002').stock_reported,false);
 const range=replenishmentWindow(new Date('2026-11-02T05:00:00Z'));const result=calculateReplenishment({products:rows,range,orders:[{platform:'ozon',order_id:'A',created_at:'2026-11-01T12:00:00Z',products_json:JSON.stringify([{sku:'9001',offer_id:'TOY',quantity:6}])}]});
 assert.equal(result.rows.find(r=>r.pid==='9001').weekly_units,6);assert.equal(result.rows.find(r=>r.pid==='9001').minimum_qty,30);assert.equal(result.rows.find(r=>r.pid==='9001').suggested_qty,5);assert.equal(result.rows.length,2);db.close();
});
test('promotion participation and prices remain specific to each activity; joined status wins candidates',()=>{
 const rows=ozonPromotionRows([{product_id:'101',sku:'9001',title:'Toy'}],[{id:101,action_price:{amount:'30',currency:'RUB'},max_action_price:{amount:'32',currency:'RUB'}}],[{id:101},{id:102,max_action_price:{amount:'20',currency:'RUB'}}]);
 assert.equal(rows.length,2);assert.equal(rows[0].participating,true);assert.equal(rows[0].action_price,30);assert.equal(rows[0].max_action_price,32);assert.equal(rows[1].participating,false);
 assert.equal(ozonPromotionRows([],[],[{id:101}])[0].participating,false);
});
test('truncated Ozon metric arrays cannot silently map order counts to impressions',()=>{
 const data={result:{data:[{dimensions:[{id:'9001'},{id:'2026-11-01'}],metrics:[2,100]}]}};
 assert.throws(()=>parseOzonAnalytics(data,['hits_view_pdp','ordered_units','revenue'],'2026-10-27','2026-11-02'),e=>e.code==='METRICS_UNAVAILABLE');
 const parsed=parseOzonAnalytics(data,['ordered_units','revenue'],'2026-10-27','2026-11-02');assert.equal(parsed[0].values.ordered_units,2);assert.equal(parsed[0].values.hits_view_pdp,null);
 assert.throws(()=>parseOzonAnalytics(data,['ordered_units','revenue'],'2026-10-20','2026-10-26'),/日期/);
});
test('Ozon seven-day product totals include every day and remain separate from yesterday and the comparison period',()=>{
 const db=fixture(),catalog=ozonCatalog(db),now=new Date('2026-11-02T05:00:00Z'),range=ozonRange({},now);
 const raw={metrics:basicMetrics,points:[{sku:'9001',date:'2026-10-27',values:{revenue:100,ordered_units:4}},{sku:'9001',date:'2026-11-01',values:{revenue:40,ordered_units:2}},{sku:'9001',date:'2026-10-24',values:{revenue:30,ordered_units:1}}]};
 const week=ozonFunnelReport(raw,catalog,range);assert.equal(week.summary.ordered_units,6);assert.equal(week.rows.find(r=>r.id==='9001').selected.ordered_units,6);assert.equal(week.pastSummary.ordered_units,1);assert.equal(week.rows.find(r=>r.id==='9002').selected.ordered_units,null);assert.equal(week.summary.hits_tocart,null);assert.equal(week.currentDays.length,7);assert.equal(week.currentDays.reduce((n,d)=>n+(d.values.ordered_units || 0),0),6);
 assert.equal(ozonRange({start:'2026-11-01',end:'2026-11-01'},now).days,1);assert.throws(()=>ozonRange({start:'2026-10-01',end:'2026-11-02'},now));db.close();
});
