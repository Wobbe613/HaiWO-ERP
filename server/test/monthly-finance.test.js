import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { calculateMonthlyFinance,installMonthlyFinance,saveMonthlyFinance,listMonthlyFinance,getMonthlyFinance,enrichMonthlyFinance } from '../src/domain/monthly-finance.js';
import { wbFulfillment } from '../src/domain/monthly-finance-analysis.js';
import { financeViewRow } from '../src/domain/wb-finance.js';

const record=(kind,values={},row='A2')=>({file:'test.xlsx',row,kind,date:'2026-10-28',sku:'SKU-A',N:'0',...values});
const input=()=>({platform:'wb',month:'2026-10',exchange_rate:'0.082',cash_ads_rub:'500',promo_bonus_rub:'5000',
  costs_cny:{overseas_handling:'10',inbound_shipping:'20.000000001',product_cost:'30.12345678',reviews:'40'},
  records:[record('sale',{N:'2',AH:'10000'}),record('return',{N:'1',AH:'1000'},'A3'),record('delivery',{AK:'250'},'A4'),record('fine',{AO:'21.96'},'A5'),record('storage',{BH:'0.9'},'A6'),record('handling',{AH:'0'},'A7'),record('loyalty',{BP:'541'},'A8')],sources:[],notes:[]});

test('monthly profit uses a fixed rate, separates RUB/CNY and never double-counts bonus or selling commissions',()=>{
  const report=calculateMonthlyFinance(input());
  assert.equal(report.payable_rub,8727.14);
  assert.equal(report.after_ads_cny,674.63);
  assert.equal(report.profit_cny,574.5);
  assert.equal(report.sales_count,2);assert.equal(report.returns_count,1);
  assert.equal(report.lines.at(-1).amount,574.5);assert.equal(report.lines.at(-1).currency,'CNY');
  assert.equal(calculateMonthlyFinance({...input(),cash_ads_rub:'15000'}).profit_cny,-614.5);
});
test('missing money, duplicate source rows and cross-month records cannot become valid zero or double totals',()=>{
  for (const mutate of [
    value=>delete value.costs_cny.product_cost,
    value=>value.exchange_rate='0',
    value=>value.records.push(value.records[0]),
    value=>value.records[0].date='2026-11-01',
    value=>value.records[0].AH='invalid',
  ]) {const value=input();mutate(value);assert.throws(()=>calculateMonthlyFinance(value));}
});
test('saved reports persist, reimport is idempotent and WB records stay outside Ozon',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    installMonthlyFinance(db);
    const value=input();const first=saveMonthlyFinance(db,'wb',value);
    assert.equal(first.inserted,true);
    assert.equal(saveMonthlyFinance(db,'wb',value).inserted,false);
    assert.equal(listMonthlyFinance(db,'wb').length,1);
    assert.equal(listMonthlyFinance(db,'ozon').length,0);
    assert.equal(getMonthlyFinance(db,'ozon','2026-10'),null);
    assert.equal(getMonthlyFinance(db,'wb','2026-10').profit_cny,574.5);
    assert.throws(()=>saveMonthlyFinance(db,'wb',{...value,cash_ads_rub:'501'}));
    assert.throws(()=>saveMonthlyFinance(db,'ozon',value));
    assert.equal(getMonthlyFinance(db,'wb','2026-10').cash_ads_rub,500);
  } finally {db.close();}
});

test('warehouse classification distinguishes a seller warehouse mentioning WB from the actual WB warehouse',()=>{
 assert.equal(wbFulfillment('Склад поставщика - везу на склад WB'),'fbs');
 assert.equal(wbFulfillment('Склад WB'),'fbw');assert.equal(wbFulfillment('', 'FBW, (МГТ, короба)'),'fbw');
 assert.equal(wbFulfillment('','FBS'),'fbs');assert.equal(wbFulfillment(''),'unknown');
 const live=financeViewRow({amount:100,raw_json:JSON.stringify({vendorCode:'SKU-A',nmId:123,officeName:'Склад поставщика - везу на склад WB',srid:'order-a'})});
 assert.equal(live.sku,'SKU-A');assert.equal(live.order_id,'order-a');assert.equal(live.fulfillment,'fbs');
});

test('SKU and fulfillment analysis keeps ads shared, reconciles to the month and preserves the previous saved version',()=>{
 const original=input(), enriched=input();
 enriched.records=enriched.records.map(row=>({...row,sku:row.kind==='storage'?'':row.sku,fulfillment:row.kind==='fine'?'fbw':row.kind==='storage'?'unknown':'fbs'}));
 enriched.analysis_details={cost_models:[{sku:'SKU-A',name:'Product A'}],cost_allocations:[{sku:'SKU-A',fulfillment:'fbs',product_cost:'30.12345678',inbound_shipping:'20.000000001',overseas_handling:'10'}],cash_ads_by_sku:{'SKU-A':'500'},reviews_by_sku:{'SKU-A':'40'}};
 const report=calculateMonthlyFinance(enriched);assert.equal(report.profit_cny,574.5);
 assert.equal(report.analysis.by_fulfillment.find(row=>row.fulfillment==='fbs').sales_count,2);
 assert.equal(report.analysis.by_fulfillment.find(row=>row.fulfillment==='fbw').fines_rub,21.96);
 assert.equal(report.analysis.by_fulfillment.find(row=>row.fulfillment==='unknown').storage_rub,0.9);
 assert.ok(report.analysis.by_fulfillment.every(row=>row.cash_ads_rub===0));assert.equal(report.analysis.shared_costs.total_cny,81);
 assert.equal(report.analysis.by_sku.find(row=>row.sku==='SKU-A').cash_ads_rub,500);
 assert.equal(report.analysis.by_fulfillment.find(row=>row.fulfillment==='fbs').direct_cost_cny,60.12);
 const bad=structuredClone(enriched);bad.analysis_details.cash_ads_by_sku['SKU-A']='499';assert.throws(()=>calculateMonthlyFinance(bad));
 const db=new DatabaseSync(':memory:');
 try{
  installMonthlyFinance(db);saveMonthlyFinance(db,'wb',original);
  const hash=db.prepare('SELECT content_hash FROM monthly_financial_reports').get().content_hash;
  assert.throws(()=>enrichMonthlyFinance(db,'wb',enriched,'stale hash'));
  assert.equal(enrichMonthlyFinance(db,'wb',enriched,hash).changed,true);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM monthly_financial_report_versions').get().n,1);
  assert.equal(getMonthlyFinance(db,'wb','2026-10').profit_cny,574.5);
  assert.equal(enrichMonthlyFinance(db,'wb',enriched,hash).changed,false);
 }finally{db.close();}
});
