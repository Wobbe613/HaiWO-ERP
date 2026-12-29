import test from 'node:test';import assert from 'node:assert/strict';import {dailyRubValues,dailyMetrics,summarizeDays,dailyCsv} from '../src/utils/dashboard.js';

test('RUB sales card, daily rows and export total original sales across dates without an exchange rate',()=>{
 const input=[
  {date:'2026-11-05',wb_sales_rows:2,wb_sales_currencies:[{currency:'RUB',amount:5073}],wb_revenue:null,ozon_sales_rows:1,ozon_sales_currencies:[{currency:'RUB',amount:99999}]},
  {date:'2026-11-06',wb_sales_rows:1,wb_sales_currencies:[{currency:'RUB',amount:1256.50}],wb_revenue:1},
  {date:'2026-11-07',wb_sales_rows:0},
 ];
 const rows=dailyMetrics(input,'wb');
 assert.equal(rows[0].saleRub,5073);assert.equal(rows[1].saleRub,1256.50);assert.equal(rows[2].saleRub,null);
 assert.equal(summarizeDays(rows).saleRub,6329.50);
 assert.equal(summarizeDays(dailyMetrics(input,'ozon')).saleRub,99999);
 const csv=dailyCsv(rows,'wb');assert.ok(csv.includes('成交销售额（RUB）'));assert.ok(csv.includes('1256.50'));
 assert.equal(summarizeDays(dailyMetrics([...input,{date:'2026-11-08',wb_sales_rows:1,wb_sales_currencies:[{currency:'RUB',amount:null}]}],'wb')).saleRub,null);
 assert.equal(summarizeDays(dailyMetrics([{date:'2026-11-08',wb_sales_rows:1,wb_sales_currencies:[{currency:'RUB',amount:0}]}],'wb')).saleRub,0);
});
test('daily RUB chart uses source amounts, never CNY conversion or the other workspace',()=>{
 const row={wb_order_count:2,wb_order_currencies:[{currency:'RUB',amount:500},{currency:'CNY',amount:99}],wb_sales_currencies:[{currency:'RUB',amount:200},{currency:'USD',amount:10}],wb_revenue:16,ozon_order_count:1,ozon_order_currencies:[{currency:'RUB',amount:800}],ozon_sales_currencies:[{currency:'RUB',amount:300}]};
 assert.deepEqual(dailyRubValues(row,'wb'),{orders:2,orderRub:500,saleRub:200});assert.deepEqual(dailyRubValues(row,'ozon'),{orders:1,orderRub:800,saleRub:300});
 assert.equal(dailyRubValues({...row,wb_revenue:null},'wb').saleRub,200);
});
test('unknown amounts and no sales records remain blank while genuine RUB zero is preserved',()=>{
 assert.deepEqual(dailyRubValues({},'wb'),{orders:0,orderRub:0,saleRub:null});
 assert.equal(dailyRubValues({wb_sales_currencies:[{currency:'RUB',amount:0}]},'wb').saleRub,0);
 assert.equal(dailyRubValues({wb_sales_currencies:[{currency:'RUB',amount:null},{currency:'RUB',amount:300}]},'wb').saleRub,null);
 assert.equal(dailyRubValues({wb_order_count:1,wb_order_currencies:[{currency:'USD',amount:20}]},'wb').orderRub,null);
});
