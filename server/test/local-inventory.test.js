import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createInventory } from '../src/domain/local-inventory.js';

function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return { db, inventory: createInventory(db) };
}
const hasStatus = code => error => error.status === code;
const link = { shopId: 'shop-wb', sku: '100' };
const secondLink = { shopId: 'shop-ozon', sku: '100' };
const product = { sku: 'LOCAL-1', name: '商品 A', onHand: 8, threshold: 2 };
const autoProduct = { ...product, auto: true, links: [link, secondLink] };
const later = new Date(Date.now() + 3600_000).toISOString();
const earlier = new Date(Date.now() - 3600_000).toISOString();
const goods = (...lines) => JSON.stringify(lines);
// Same columns as the filtered erp_orders projection used by the shop pool.
const order = (overrides = {}) => ({
  order_id: 'ONE', warehouse:'默认海外仓', status: 'new', fulfillment: 'fbs', created_at: later,
  updated_at: later, canceled_at: null, delivered_at: null,
  products_json: goods({ chrtId: 100, quantity: 1 }), ...overrides,
});
function balance(ledger) {
  const [{ onHand, reserved, available }] = ledger.list();
  return [onHand, reserved, available];
}

test('manual is the default, initial stock, adjustments and revisions persist independently of snapshots', t => {
  const { db, inventory: inv } = setup(t);
  const item = inv.create({ ...product, links: [link] });
  assert.equal(item.auto, false);
  db.exec("CREATE TABLE stocks(qty_available); INSERT INTO stocks VALUES (12345)");
  assert.equal(inv.reconcile(link.shopId, 'wb', [order()]), 0);
  const added = inv.move(item.id, { revision: 1, type: 'in', quantity: 6, note: '采购入库' });
  assert.equal(added.available, 14);
  assert.throws(() => inv.move(item.id, { revision: 1, type: 'out', quantity: 1 }), hasStatus(409));
  assert.throws(() => inv.edit(item.id, { ...product, revision: 1 }), hasStatus(409));
  inv.move(item.id, { revision: 2, type: 'out', quantity: 4 });
  inv.move(item.id, { revision: 3, type: 'count', quantity: 0 });
  db.exec('DELETE FROM stocks');
  const reopened = createInventory(db);
  assert.deepEqual(balance(reopened), [0, 0, 0]);
  assert.deepEqual(reopened.history(item.id).map(r => [r.type, r.delta, r.onHand]), [
    ['count', -10, 0], ['out', -4, 10], ['in', 6, 14], ['create', 8, 8],
  ]);
  assert.equal(reopened.history(item.id)[2].note, '采购入库');
});

test('invalid quantities and duplicate mappings leave the original ledger untouched', t => {
  const { inventory: inv } = setup(t);
  for (const extra of [
    { name: ' ' }, { sku: '' }, { onHand: -1 }, { threshold: 0.5 }, { auto: true },
    { auto: 'no' }, { links: [link, link] }, { links: [{ shopId: '', sku: '10' }] },
  ]) assert.throws(() => inv.create({ ...product, ...extra }), hasStatus(400));
  const a = inv.create(autoProduct);
  const b = inv.create({ ...product, sku: 'LOCAL-2', links: [{shopId:'shop-wb',sku:'200'}] });
  assert.throws(() => inv.create({ ...product, sku: 'local-1' }), hasStatus(409));
  assert.throws(() => inv.create({ ...product, sku: 'LOCAL-3', links: [link] }), hasStatus(409));
  assert.throws(() => inv.edit(b.id, { revision: 1, links: [link] }), hasStatus(409));
  for (const quantity of [null, false, '', -1, 1.2, Infinity, 0]) {
    assert.throws(() => inv.move(a.id, { type:'out', quantity, revision:1 }), hasStatus(400));
  }
  assert.throws(() => inv.move(a.id, { type:'out', quantity:9, revision:1 }), hasStatus(409));
  assert.throws(() => inv.history(999), hasStatus(404));
  assert.deepEqual(inv.list(), [b, a]);
  assert.equal(inv.history(b.id).length, 1);
});

test('activation, later link additions and re-enablement have their own cutoffs', t => {
  const { inventory: inv } = setup(t);
  const item = inv.create({ ...product, links: [link] });
  const old = order({ created_at: earlier });
  assert.equal(inv.reconcile(link.shopId, 'wb', [old]), 0);
  inv.edit(item.id, { auto:true, revision:1 });
  assert.equal(inv.reconcile(link.shopId, 'wb', [old]), 0);
  inv.edit(item.id, { links: [link, secondLink], revision:2 });
  const ozonOrder = order({created_at:earlier, products_json:goods({sku:100,quantity:2})});
  assert.equal(inv.reconcile(secondLink.shopId, 'ozon', [ozonOrder]), 0);
  inv.edit(item.id, { auto:false, revision:3 });
  inv.edit(item.id, { auto:true, revision:4 });
  assert.equal(inv.reconcile(link.shopId, 'wb', [old]), 0);
  assert.equal(inv.reconcile(link.shopId, 'wb', [order()]), 1);
  assert.deepEqual(balance(inv), [8,0,8]);
  inv.approve({lines:inv.pending()});
  assert.deepEqual(balance(inv), [8, 1, 7]);
});

test('cross-shop sharing uses distinct order identities, handles repeated SKU lines, cancellation and fulfillment once', t => {
  const { db, inventory: inv } = setup(t);
  const item = inv.create(autoProduct);
  const wb = order();
  const oz = order({ products_json: goods({ sku:100, quantity:2 }, { sku:'100', quantity:'2' }) });
  assert.equal(inv.reconcile(link.shopId, 'wb', [wb, wb]), 1);
  assert.equal(inv.reconcile(secondLink.shopId, 'ozon', [oz]), 1);
  assert.deepEqual(balance(inv), [8,0,8]);
  inv.approve({lines:inv.pending()});
  assert.deepEqual(balance(inv), [8, 5, 3]);
  assert.throws(() => inv.move(item.id, { type:'out', quantity:4, revision:3 }), hasStatus(409));
  assert.throws(() => inv.edit(item.id, { auto:false, revision:3 }), hasStatus(409));
  assert.throws(() => inv.edit(item.id, { links:[link], revision:3 }), hasStatus(409));
  const restarted = createInventory(db);
  assert.equal(restarted.reconcile(secondLink.shopId, 'ozon', [oz]), 0);
  assert.equal(restarted.reconcile(link.shopId, 'wb', [{...wb, status:'cancelled', products_json:'[]'}]), 1);
  assert.equal(restarted.reconcile(link.shopId, 'wb', [wb]), 0);
  assert.deepEqual(balance(restarted), [8, 4, 4]);
  assert.equal(restarted.reconcile(secondLink.shopId, 'ozon', [{...oz, status:'delivered'}]), 1);
  assert.equal(restarted.reconcile(secondLink.shopId, 'ozon', [{...oz, status:'returned'}, oz]), 1);
  assert.deepEqual(balance(restarted), [4, 0, 4]);
  assert.deepEqual(restarted.history(item.id).map(h => [h.type,h.delta,h.reservedDelta]), [
    ['fulfill',-4,-4], ['release',0,-1], ['reserve',0,4], ['reserve',0,1], ['create',8,0],
  ]);
  assert.equal(restarted.edit(item.id, { revision:5, auto:false, links:[] }).auto, false);
});

test('unmapped sizes, historical rows, FBO, malformed lines, unknown shops and partial polls do not alter stock', t => {
  const { inventory: inv } = setup(t);
  inv.create(autoProduct);
  assert.equal(inv.reconcile('other', 'wb', [order()]), 0);
  assert.equal(inv.reconcile(link.shopId, 'wb', [
    order({ platform:'ozon' }), order({ fulfillment:'fbo' }), order({ fulfillment:null }),
    order({ created_at:'invalid' }), order({ created_at:earlier }), order({ products_json:'{}' }),
    order({ products_json:'[' }), order({ products_json:goods({ nmId:100, chrtId:101 }) }),
    order({ products_json:goods({ chrtId:100, quantity:-1 }) }),
  ]), 0);
  assert.equal(inv.reconcile(link.shopId, 'wb', [order()]), 1);
  assert.equal(inv.reconcile(link.shopId, 'wb', []), 0);
  inv.approve({lines:inv.pending()});
  assert.deepEqual(balance(inv), [8, 1, 7]);
});

test('shortages remain visible, stale edits cannot double-reserve, and a later return needs an explicit receipt', t => {
  const { inventory: inv } = setup(t);
  const item = inv.create(autoProduct);
  const original = order({ products_json:goods({sku:100,quantity:9}) });
  const updated = order({ products_json:goods({sku:100,quantity:10}),updated_at:new Date(Date.parse(later)+5000).toISOString() });
  const poll = (...rows) => inv.reconcile(secondLink.shopId, 'ozon', rows);
  assert.equal(poll(original, updated, original), 2);
  const [short]=inv.pending();
  assert.throws(()=>inv.approve({lines:[short]}),hasStatus(409));
  inv.resolve(short.id,{...short,warehouseId:1,previousWarehouseId:null});
  assert.deepEqual(balance(inv), [8,10,-2]);
  inv.move(item.id,{type:'count',quantity:7,revision:2});
  assert.deepEqual(balance(inv), [7,10,-3]);
  assert.equal(poll({...updated,status:'delivered'}), 1);
  assert.equal(poll({...updated,status:'returned'}), 1);
  assert.deepEqual(balance(inv), [-3,0,-3]);
  const [r]=inv.pending();
  inv.resolve(r.id,{...r,previousWarehouseId:1,warehouseId:1,quantity:10});
  assert.deepEqual(balance(inv), [7,0,7]);
});

test('failed batch rolls back ledger, movements and deduplication records', t => {
  const { db, inventory: inv } = setup(t);
  const item = inv.create(autoProduct);
  db.exec("CREATE TRIGGER bad BEFORE INSERT ON local_inventory_history WHEN NEW.reserved=2 BEGIN SELECT RAISE(ABORT,'fail'); END");
  const rows = [order(), order({ order_id:'TWO' })];
  assert.equal(inv.reconcile(link.shopId,'wb',rows),2);
  assert.throws(()=>inv.approve({lines:inv.pending()}));
  assert.deepEqual(inv.list(), [item]);
  assert.equal(inv.pending().length,2);
  db.exec('DROP TRIGGER bad');
  assert.equal(inv.approve({lines:inv.pending()}).approved,2);
  assert.deepEqual(balance(inv), [8,2,6]);
  for (let i=0; i<105; i++) inv.move(item.id, { type:'in', quantity:1, revision:i+3 });
  assert.equal(inv.history(item.id).length, 100);
  assert.equal(inv.history(item.id)[0].onHand, 113);
});

test('terminal first observation is idempotent; later cancellation of a different order does not restore sold units', t => {
  const { inventory: inv } = setup(t);
  const item = inv.create(autoProduct);
  const poll = (...rows) => inv.reconcile(link.shopId, 'wb', rows);
  assert.equal(poll(order({ status:'sold' }), order({ order_id:'TWO', status:'cancelled' })), 1);
  const [sold]=inv.pending();
  inv.resolve(sold.id,{...sold,warehouseId:1,previousWarehouseId:null});
  assert.equal(poll(order(), order({ order_id:'TWO' }), order({status:'returned'})), 1);
  assert.deepEqual(balance(inv), [7,0,7]);
  assert.equal(inv.history(item.id)[0].type, 'fulfill');
  assert.equal(poll(order({ order_id:'THREE' })), 1);
  inv.approve({lines:inv.pending().filter(o=>o.orderId==='THREE')});
  inv.edit(item.id, {revision:3, threshold:4});
  assert.equal(poll(order({ order_id:'THREE', canceled_at:later, products_json:null })), 1);
  assert.deepEqual(balance(inv), [7,0,7]);
});

test('partial fulfillment releases the full hold but only shipped units leave stock', t => {
  const {inventory:inv}=setup(t);
  inv.create(autoProduct);
  const poll=(status,quantity)=>inv.reconcile(secondLink.shopId,'ozon',
    [order({status, products_json:goods({sku:'100',quantity})})]);
  poll('awaiting_deliver',5);
  inv.approve({lines:inv.pending()});
  poll('awaiting_cancel_approval',5);
  assert.deepEqual(balance(inv),[8,5,3]);
  poll('delivered',3);
  poll('delivered',3);
  assert.deepEqual(balance(inv),[5,0,5]);
});

test('same SKU in two overseas warehouses matches each store, releases original and receives only inspected quantities', t=>{
  const {db,inventory:inv}=setup(t);
  const item=inv.create(autoProduct);
  inv.saveWarehouse({id:1,name:'东仓'});
  inv.saveWarehouse({name:'西仓'});
  inv.move(item.id,{revision:1,type:'in',quantity:12,warehouseId:2});
  const snapshot=()=>inv.list()[0].bins.map(b=>[b.onHand,b.reserved]);
  const wb=order({warehouse:'东仓',products_json:goods({chrtId:100,quantity:3})});
  const oz=order({warehouse:'东仓',warehouse_code:'52',products_json:goods({sku:100,quantity:5})});
  inv.saveRoute(secondLink.shopId,{warehouseId:2,source:'52'});
  const a=(status,fields={})=>inv.reconcile(link.shopId,'wb',[{...wb,status,...fields}]);
  const b=(status,fields={})=>inv.reconcile(secondLink.shopId,'ozon',[{...oz,status,...fields}]);
  a('new'); b('new'); a('new'); b('new');
  assert.deepEqual(snapshot(),[[8,0],[12,0]]);
  inv.approve({lines:inv.pending()});
  assert.deepEqual(snapshot(),[[8,3],[12,5]]);
  a('cancelled',{warehouse:'西仓'});
  b('delivered',{warehouse_code:'88'});
  assert.deepEqual(snapshot(),[[8,0],[7,0]]);
  b('return_requested');
  assert.equal(inv.pending().length,0);
  b('returned'); b('returned');
  assert.deepEqual(snapshot(),[[8,0],[7,0]]);
  const [r]=createInventory(db).pending();
  const receive={...r,quantity:2,warehouseId:1,previousWarehouseId:2};
  inv.resolve(r.id,receive);
  assert.throws(()=>inv.resolve(r.id,receive),hasStatus(409));
  assert.deepEqual(snapshot(),[[10,0],[7,0]]);
  const [rest]=inv.pending();
  inv.resolve(rest.id,{...rest,quantity:1,warehouseId:1,previousWarehouseId:2,close:true});
  b('returned');
  assert.equal(inv.pending().length,0);
  assert.deepEqual(snapshot(),[[11,0],[7,0]]);
  assert.deepEqual(balance(inv),[18,0,18]);
  assert.equal(inv.history(item.id,1).filter(r=>r.type==='restock').length,2);
  assert.throws(()=>inv.move(item.id,{type:'out',warehouseId:2,quantity:8,revision:inv.list()[0].revision}),hasStatus(409));
});

test('unknown warehouse waits for a decision, maps existing and future orders only in that shop', t=>{
  const {inventory:inv}=setup(t);
  inv.create(autoProduct);
  const run=(id,status='new',warehouse='外部仓')=>inv.reconcile(link.shopId,'wb',[order({order_id:id,status,warehouse})]);
  run('a');run('a');run('b','sold');run('c');run('c','cancelled');
  run('d','new',null);
  assert.equal(inv.pending().length,3);
  assert.deepEqual(balance(inv),[8,0,8]);
  inv.saveRoute(secondLink.shopId,{warehouseId:1,source:'外部仓'});
  assert.ok(inv.pending().every(o=>o.reason==='唯一足量仓'));
  inv.saveRoute(link.shopId,{warehouseId:1,source:'外部仓'});
  assert.deepEqual(balance(inv),[8,0,8]);
  assert.equal(inv.pending().filter(o=>o.reason==='平台仓匹配').length,2);
  for(const id of ['a','b']){
    const line=inv.pending().find(o=>o.orderId===id);
    inv.resolve(line.id,{...line,warehouseId:line.suggested,previousWarehouseId:null});
  }
  assert.deepEqual(balance(inv),[7,1,6]);
  const [task]=inv.pending();
  const confirm={...task,warehouseId:1,previousWarehouseId:null};
  inv.resolve(task.id,confirm);
  assert.throws(()=>inv.resolve(task.id,confirm),hasStatus(409));
  run('e');run('a','cancelled');run('d','sold',null);
  inv.approve({lines:inv.pending()});
  assert.deepEqual(balance(inv),[6,1,5]);
  run('f','returned');
  const [line]=inv.pending();
  inv.resolve(line.id,{...line,warehouseId:1,previousWarehouseId:null});
  assert.deepEqual(balance(inv),[5,1,4]);
  const [ret]=inv.pending();
  inv.resolve(ret.id,{...ret,warehouseId:1,previousWarehouseId:1,quantity:0,close:true});
  assert.equal(inv.pending().length,0);
  assert.deepEqual(balance(inv),[5,1,4]);
});

test('per-shop defaults stay provisional, survive restart, yield to a route, and reject stale reviews', t=>{
  const {db,inventory:inv}=setup(t);
  const item=inv.create(autoProduct);
  inv.saveWarehouse({name:'B'});
  inv.move(item.id,{warehouseId:2,type:'in',quantity:9,revision:1});
  const wb=order({warehouse:'external'});
  inv.reconcile(link.shopId,'wb',[wb]);
  inv.reconcile(secondLink.shopId,'ozon',[{...wb,products_json:goods({sku:100,quantity:1})}]);
  assert.ok(inv.pending().every(o=>o.review&&!o.suggested));
  inv.saveRoute(link.shopId,{shopDefault:true,warehouseId:2});
  const [first,second]=createInventory(db).pending();
  assert.equal(first.suggested,2);
  assert.equal(second.suggested,null);
  inv.saveRoute(link.shopId,{source:'external',warehouseId:1});
  inv.reconcile(link.shopId,'wb',[wb]);
  assert.equal(inv.pending()[0].suggested,1);
  assert.throws(()=>inv.approve({lines:[first]}),hasStatus(409));
  assert.deepEqual(balance(inv),[17,0,17]);
  inv.saveRoute(link.shopId,{source:'external',remove:true});
  inv.approve({lines:[inv.pending()[0]]});
  const [held]=inv.openAssignments();
  assert.equal(held.warehouseId,2);
  inv.reassign(held.id,{...held,destination:1});
  assert.throws(()=>inv.reassign(held.id,{...held,destination:1}),hasStatus(409));
  assert.deepEqual(inv.list()[0].bins.map(b=>b.reserved),[1,0]);
  inv.reconcile(link.shopId,'wb',[{...wb,status:'sold'}]);
  assert.deepEqual(inv.list()[0].bins.map(b=>b.onHand),[7,9]);
  assert.equal(inv.openAssignments().length,0);
});

test('cumulative shortages, duplicated and cancelled lines cannot be bulk approved',t=>{
  const {inventory:inv}=setup(t);
  inv.create({...autoProduct,onHand:1});
  const rows=[order(),order({order_id:'TWO'})];
  inv.reconcile(link.shopId,'wb',rows);
  const [one,two]=inv.pending();
  assert.equal(two.left,-1);
  for(const lines of [[one,two],[one,one]]){
    assert.throws(()=>inv.approve({lines}),hasStatus(409));
    assert.deepEqual(balance(inv),[1,0,1]);
  }
  inv.reconcile(link.shopId,'wb',[{...rows[0],status:'cancelled'}]);
  assert.throws(()=>inv.approve({lines:[one]}),hasStatus(409));
  inv.approve({lines:inv.pending()});
  assert.deepEqual(balance(inv),[1,1,0]);
});

test('partial return before shipping warehouse is resolved does not erase the original shipment',t=>{
  const {inventory:inv}=setup(t);
  inv.create(autoProduct);
  const poll=(status,quantity)=>inv.reconcile(secondLink.shopId,'ozon',[order({status,warehouse:null,products_json:goods({sku:100,quantity})})]);
  poll('delivered',5);poll('returned',2);
  const [task]=inv.pending();
  assert.equal(task.shipped,5);
  inv.resolve(task.id,{...task,warehouseId:1,previousWarehouseId:null});
  assert.deepEqual(balance(inv),[3,0,3]);
  const [r]=inv.pending();
  inv.resolve(r.id,{...r,quantity:2,warehouseId:1,previousWarehouseId:1});
  poll('returned',2);
  assert.deepEqual(balance(inv),[5,0,5]);
});

test('existing inventory and open holds upgrade in place, and are not seeded twice',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`
    CREATE TABLE local_inventory(id INTEGER PRIMARY KEY,sku TEXT,name TEXT,onHand INTEGER,reserved INTEGER,
      threshold INTEGER,auto INTEGER,revision INTEGER,updatedAt TEXT);
    INSERT INTO local_inventory VALUES(9,'ABC','A',50,2,5,1,7,'2026-01-01');
    CREATE TABLE local_inventory_orders(shopId TEXT,platform TEXT,orderId TEXT,sku TEXT,itemId INTEGER,qty INTEGER,
      state TEXT,stamp INTEGER,PRIMARY KEY(shopId,platform,orderId,sku));
    INSERT INTO local_inventory_orders VALUES('shop-wb','wb','ONE','100',9,2,'held',1);
    CREATE TABLE local_inventory_links(shopId TEXT,sku TEXT,itemId INTEGER,since INTEGER,PRIMARY KEY(shopId,sku));
    INSERT INTO local_inventory_links VALUES('shop-wb','100',9,1);
  `);
  createInventory(db);
  const inv=createInventory(db);
  assert.deepEqual(inv.list()[0].bins,[{warehouseId:1,onHand:50,reserved:2,available:48}]);
  inv.reconcile('shop-wb','wb',[order({status:'cancelled'})]);
  assert.deepEqual(inv.list()[0].bins,[{warehouseId:1,onHand:50,reserved:0,available:50}]);
});
