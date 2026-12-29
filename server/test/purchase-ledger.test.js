import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {installPurchaseLedger,purchaseLedgerRows,createPurchaseLine,updatePurchaseLine,validatePurchaseLine,setPurchaseLineDeleted} from '../src/domain/purchase-ledger.js';
import {calculateReplenishment,replenishmentWindow} from '../src/domain/replenishment.js';

function database(){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE purchase_orders(id INTEGER PRIMARY KEY,po_number TEXT UNIQUE,status TEXT,note TEXT,created_at TEXT,updated_at TEXT);
  CREATE TABLE purchase_items(id INTEGER PRIMARY KEY,purchase_order_id INTEGER,platform TEXT,sku TEXT,name TEXT,qty REAL NOT NULL DEFAULT 0,received_qty REAL NOT NULL DEFAULT 0,unit_cost REAL NOT NULL DEFAULT 0,UNIQUE(purchase_order_id,platform,sku));`);
 installPurchaseLedger(db);return db;
}
const line=extra=>({sku:'PARROTTOY-A208',product_id:'101',name:'鹦鹉攀爬架 A208',qty:198,unit_cost:39.55,purchase_date:'2026-10-29',factory_ship_date:'2026-10-31',
 image_url:'https://basket-1.wbbasket.ru/photo.jpg',supplier_url:'https://detail.1688.com/offer/123.html?x=1&y=2',purchase_note:'20个/箱，白色',carton_count:11,
 warehouse:'俄罗斯仓',domestic_warehouse:'佛山',tracking_no:'SF1234567890',pack_info:'60×40×50 cm；21.5 kg',...extra});

test('migration is repeatable and preserves legacy multi-SKU rows, header progress and notes',()=>{
 const db=database();try{
  db.exec("INSERT INTO purchase_orders VALUES(1,'OLD-PO','shipped','旧备注','2026-10-01','2026-10-01'); INSERT INTO purchase_items(purchase_order_id,platform,sku,qty,unit_cost) VALUES(1,'wb','A',10,2),(1,'wb','B',20,3)");
  installPurchaseLedger(db);const rows=purchaseLedgerRows(db,'wb');assert.equal(rows.length,2);assert.ok(rows.every(r=>r.progress==='shipped'&&r.purchase_note==='旧备注'));
  const b=rows.find(r=>r.sku==='B');updatePurchaseLine(db,b.id,{revision:b.revision,progress:'ordered'},'wb');
  assert.equal(purchaseLedgerRows(db,'wb').find(r=>r.sku==='A').progress,'shipped');
 }finally{db.close();}
});
test('all Excel-style fields round-trip, amount defaults to quantity times price, and actual invoice totals can override it',()=>{
 const db=database();try{
  let row=createPurchaseLine(db,line(),'wb');assert.equal(row.amount,7830.9);assert.equal(row.amount_is_manual,false);assert.equal(row.revision,1);
  for(const [field,value] of Object.entries(line()))assert.equal(row[field],value);
  row=updatePurchaseLine(db,row.id,{revision:row.revision,total_amount:7831,qty:199},'wb');assert.equal(row.amount,7831);assert.equal(row.amount_is_manual,true);
  row=updatePurchaseLine(db,row.id,{revision:row.revision,total_amount:null},'wb');assert.equal(row.amount,7870.45);assert.equal(row.revision,3);
 }finally{db.close();}
});
test('stale changes and other-platform edits are rejected without modifying any field',()=>{
 const db=database();try{
  const row=createPurchaseLine(db,line(),'wb');
  updatePurchaseLine(db,row.id,{revision:1,tracking_no:'NEW'},'wb');
  assert.throws(()=>updatePurchaseLine(db,row.id,{revision:1,qty:999},'wb'),e=>e.status===409);
  assert.throws(()=>updatePurchaseLine(db,row.id,{revision:2,qty:999},'ozon'),e=>e.status===404);
  assert.throws(()=>updatePurchaseLine(db,row.id,{revision:2,platform:'ozon'},'wb'));
  assert.equal(purchaseLedgerRows(db,'ozon').length,0);assert.equal(purchaseLedgerRows(db,'wb')[0].qty,198);
 }finally{db.close();}
});
test('invalid dates, quantities, unsafe links, receipt states and fractional pieces are rejected before writing',()=>{
 const db=database();try{
  for(const extra of [{qty:0},{qty:1.5},{qty:NaN},{unit_cost:-1},{unit_cost:3.1415},{sku:''},{purchase_date:'2026-02-30'},
   {factory_ship_date:'2026-10-01'},{supplier_url:'javascript:alert(1)'},{image_url:'file:///secret'},
   {received_qty:199},{progress:'partially_received',received_qty:0},{progress:'draft',received_qty:1}]){
   assert.throws(()=>createPurchaseLine(db,line(extra),'wb'));
  }
  assert.equal(db.prepare('SELECT count(*) n FROM purchase_orders').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM purchase_items').get().n,0);
 }finally{db.close();}
});
test('failed database writes roll back both order header and detail',()=>{
 const db=database();try{
  db.exec("CREATE TRIGGER fail_line BEFORE INSERT ON purchase_items BEGIN SELECT RAISE(ABORT,'write failed'); END");
  assert.throws(()=>createPurchaseLine(db,line(),'wb'));assert.equal(db.prepare('SELECT count(*) n FROM purchase_orders').get().n,0);
 }finally{db.close();}
});
test('factory dispatch does not reduce replenishment; head-leg transit and partial receipts deduct only outstanding pieces',()=>{
 const db=database();try{
  let row=createPurchaseLine(db,line({qty:50,progress:'factory_shipped'}),'wb');
  const plan=()=>calculateReplenishment({products:[{platform:'wb',pid:'101',stock_reported:true,total_qty:0}],
   orders:[{platform:'wb',order_id:'O1',status:'new',created_at:'2026-10-25',products_json:JSON.stringify([{nmId:'101',quantity:10}])}],
   purchases:db.prepare('SELECT i.platform,COALESCE(NULLIF(i.product_id,\'\'),i.sku) sku,i.qty,i.received_qty,COALESCE(i.progress,p.status) status FROM purchase_items i JOIN purchase_orders p ON p.id=i.purchase_order_id WHERE i.deleted_at IS NULL').all(),
   range:replenishmentWindow(new Date('2026-10-31T00:00:00Z'))}).rows[0];
  assert.equal(plan().inbound,0);assert.equal(plan().suggested_qty,50);
  row=updatePurchaseLine(db,row.id,{revision:row.revision,progress:'in_transit'},'wb');assert.equal(plan().inbound,50);
  row=updatePurchaseLine(db,row.id,{revision:row.revision,progress:'partially_received',received_qty:20},'wb');assert.equal(plan().inbound,30);
  row=setPurchaseLineDeleted(db,row.id,{revision:row.revision},'wb',true);assert.equal(plan().inbound,0);assert.equal(plan().suggested_qty,50);
  row=setPurchaseLineDeleted(db,row.id,{revision:row.revision},'wb',false);assert.equal(plan().inbound,30);assert.equal(plan().suggested_qty,20);
  row=updatePurchaseLine(db,row.id,{revision:row.revision,progress:'completed'},'wb');assert.equal(row.received_qty,50);assert.equal(plan().inbound,0);
  row=updatePurchaseLine(db,row.id,{revision:row.revision,progress:'cancelled'},'wb');assert.equal(plan().inbound,0);
 }finally{db.close();}
});
test('identical SKU values on different platforms stay separate, and currency is recorded without conversion',()=>{
 const db=database();try{
  createPurchaseLine(db,line(),'wb');createPurchaseLine(db,line({currency:'RUB'}),'ozon');
  assert.equal(purchaseLedgerRows(db,'wb')[0].currency,'CNY');assert.equal(purchaseLedgerRows(db,'ozon')[0].currency,'RUB');
  assert.equal(validatePurchaseLine(line({progress:'completed'}),'wb').received_qty,198);
 }finally{db.close();}
});
