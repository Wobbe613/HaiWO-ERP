import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateReplenishment, replenishmentWindow } from '../src/domain/replenishment.js';

const range=replenishmentWindow(new Date('2026-10-31T10:00:00Z'));
const product=(pid,available=10,extra={})=>({platform:'wb',pid:String(pid),offer_id:'SKU-'+pid,stock_reported:available!=null,total_qty:available,...extra});
const order=(id,items,extra={})=>({platform:'wb',order_id:String(id),created_at:'2026-10-25T12:00:00+03:00',status:'new',products_json:JSON.stringify(items),...extra});
const item=(id,qty=1)=>({nmId:String(id),quantity:qty});
const calculate=options=>calculateReplenishment({range,...options});

test('the week is seven complete Moscow calendar days, excluding today',()=>{
  assert.equal(range.start,'2026-10-24');assert.equal(range.end,'2026-10-30');
  assert.equal(range.lead_days,35);assert.equal(range.weeks,5);assert.equal(range.risk_days,90);
  const nearMidnight=replenishmentWindow(new Date('2026-10-30T22:30:00Z'));
  assert.deepEqual(nearMidnight,range);
  const {rows:[row]}=calculate({products:[product(101)],orders:[
    order('start',[item(101,2)],{created_at:'2026-10-23T21:00:00Z'}),
    order('end',[item(101,3)],{created_at:'2026-10-30T20:59:59Z'}),
    order('too-early',[item(101,99)],{created_at:'2026-10-23T20:59:59Z'}),
    order('today',[item(101,99)],{created_at:'2026-10-30T21:00:00Z'}),
  ]});
  assert.equal(row.weekly_units,5);assert.equal(row.minimum_qty,25);
});

test('count order pieces per product, deduplicate orders, exclude cancellation and returns, and multiply by five',()=>{
  const current=order('same',[item(101,2),item(101,3),item(102)],{updated_at:'2026-10-26T10:00:00Z'});
  const {rows}=calculate({products:[product(101,1),product(102,0)],orders:[
    order('same',[item(101,100)],{updated_at:'2026-10-25T10:00:00Z'}),current,current,
    order('cancel',[item(101,99)],{status:'cancelled'}),
    order('returned',[item(101,99)],{status:'returned'}),
    order('cancel-date',[item(101,99)],{canceled_at:'2026-10-26'}),
    order('line-cancel',[{...item(101,99),isCancel:true},{...item(101,99),status:'returned'}]),
  ]});
  const a=rows.find(r=>r.pid==='101'),b=rows.find(r=>r.pid==='102');
  assert.equal(a.weekly_units,5);assert.equal(a.weekly_orders,1);assert.equal(a.minimum_qty,25);assert.equal(a.suggested_qty,24);
  assert.equal(b.weekly_units,1);assert.equal(b.minimum_qty,5);assert.equal(b.suggested_qty,5);
});

test('only actual in-transit outstanding quantities reduce the minimum shortage; drafts and cancelled purchases do not',()=>{
  const {rows:[row]}=calculate({products:[product(101,10,{variant_ids:['variant-101']})],orders:[order(1,[item(101,7)])],purchases:[
    {platform:'wb',sku:'SKU-101',status:'shipped',qty:8,received_qty:3},
    {platform:'wb',sku:'variant-101',status:'in_transit',qty:3,received_qty:0},
    {platform:'wb',sku:'101',status:'partially_received',qty:2,received_qty:9},
    {platform:'wb',sku:'101',status:'draft',qty:100,received_qty:0},
    {platform:'wb',sku:'101',status:'cancelled',qty:100,received_qty:0},
    {platform:'ozon',sku:'SKU-101',status:'shipped',qty:100,received_qty:0},
  ]});
  assert.equal(row.inbound,8);assert.equal(row.minimum_qty,35);assert.equal(row.suggested_qty,17);assert.equal(row.coverage_days,10);
});

test('90 days exactly is allowed, more than 90 is flagged using current inventory without inbound',()=>{
  const {rows}=calculate({products:[product(101,90),product(102,91)],orders:[order(1,[item(101,7),item(102,7)])],purchases:[
    {platform:'wb',sku:'101',status:'in_transit',qty:1000,received_qty:0},
  ]});
  const a=rows.find(r=>r.pid==='101'),b=rows.find(r=>r.pid==='102');
  assert.equal(a.coverage_days,90);assert.equal(a.risk_warning,false);
  assert.equal(b.coverage_days,91);assert.equal(b.risk,'slow');assert.equal(b.risk_warning,true);
  assert.equal(a.suggested_qty,0);assert.equal(b.suggested_qty,0);
});

test('zero recent orders with stock gives a separate risk without inventing a sale-through date; unknown stock remains unknown',()=>{
  const {rows,summary}=calculate({products:[product(101,5),product(102,0),product(103,null)],orders:[order(1,[item(103,2)])]});
  const a=rows.find(r=>r.pid==='101'),b=rows.find(r=>r.pid==='102'),c=rows.find(r=>r.pid==='103');
  assert.equal(a.risk,'no_orders');assert.equal(a.coverage_days,null);assert.equal(a.risk_warning,true);
  assert.equal(b.risk,'no_demand');assert.equal(b.risk_warning,false);
  assert.equal(c.minimum_qty,10);assert.equal(c.available,null);assert.equal(c.suggested_qty,null);assert.equal(c.risk,'stock_unknown');
  assert.equal(summary.products,3);assert.equal(summary.unknown_stock,1);
});

test('WB and Ozon with the same identifiers keep independent order demand, stock and transit',()=>{
  const {rows}=calculate({products:[product(101,10),product(101,20,{platform:'ozon'})],orders:[
    order(1,[item(101,2)]),order(1,[{sku:'101',quantity:9}],{platform:'ozon'}),
  ],purchases:[{platform:'ozon',sku:'SKU-101',qty:3,received_qty:0,status:'in_transit'}]});
  const wb=rows.find(r=>r.platform==='wb'),ozon=rows.find(r=>r.platform==='ozon');
  assert.equal(wb.weekly_units,2);assert.equal(wb.suggested_qty,0);assert.equal(wb.inbound,0);
  assert.equal(ozon.weekly_units,9);assert.equal(ozon.suggested_qty,22);assert.equal(ozon.inbound,3);
});

test('orders for an uncatalogued product remain visible and incomplete order coverage never becomes zero demand',()=>{
  const {rows}=calculate({products:[product(101,0)],orders:[order(1,[item(999,2)])],ordersComplete:{wb:false}});
  assert.equal(rows.length,2);
  for(const row of rows){assert.equal(row.weekly_units,null);assert.equal(row.minimum_qty,null);assert.equal(row.suggested_qty,null);assert.equal(row.risk,'orders_unknown');}
});

test('malformed order quantities suspend platform forecasts rather than silently lowering the estimate',()=>{
  const result=calculate({products:[product(101),product(101,20,{platform:'ozon'})],orders:[
    order(1,[item(101,'bad')]),order(2,[{sku:'101',quantity:2}],{platform:'ozon'}),
  ]});
  assert.equal(result.invalid_orders,1);
  assert.equal(result.rows.find(r=>r.platform==='wb').minimum_qty,null);
  assert.equal(result.rows.find(r=>r.platform==='ozon').minimum_qty,10);
});
