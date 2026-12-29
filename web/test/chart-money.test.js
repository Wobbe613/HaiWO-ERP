import test from 'node:test';
import assert from 'node:assert/strict';
import { chartAmount, moneyOptions, tooltipMoney } from '../src/utils/chart-money.js';
const money = (currency,amount) => ({currency,amount});
const day = {wb_order_count:5, wb_order_currencies:[money('CNY',4697.47)], wb_club_estimates:[money('CNY',4462.6)], wb_sales_rows:0,
  ozon_order_count:1,ozon_order_currencies:[money('RUB',2000)]};
test('WB CNY dashboard respects the feed currency, Club estimate and distinct sale day', () => {
  assert.deepEqual(tooltipMoney(day,'wb',true),{orders:5,order:'CNY 4,697.47',club:'CNY 4,462.60',sales:'当日暂无成交记录'});
  assert.equal(tooltipMoney(day,'wb',false).club,null);
  assert.equal(chartAmount(day,'wb','order:CNY'),4697.47);
  assert.equal(chartAmount(day,'wb','order:RUB'),null);
  assert.equal(chartAmount(day,'wb','sales:CNY'),null);
  assert.deepEqual(moneyOptions([day],['wb'],'order').map(o=>o.value),['order:CNY']);
  assert.equal(tooltipMoney(day,'ozon',true).order,'RUB 2,000.00');
});
test('separate currencies and actual sale values, retain zero and reject unknown amounts', () => {
  const row = {...day,wb_order_currencies:[money('CNY',0),money('RUB',9)],wb_sales_rows:1,wb_sales_currencies:[money('RUB',10)]};
  assert.equal(tooltipMoney(row,'wb',false).order,'CNY 0.00 · RUB 9.00');
  assert.equal(tooltipMoney(row,'wb',false).sales,'RUB 10.00');
  assert.deepEqual(moneyOptions([row],['wb'],'order').map(o=>o.value),['order:CNY','order:RUB']);
  assert.equal(chartAmount(row,'wb','order:CNY'),0);
  assert.equal(chartAmount(row,'wb','sales:RUB'),10);
  row.wb_sales_currencies[0].amount=null;
  assert.equal(chartAmount(row,'wb','sales:RUB'),null);
  assert.equal(tooltipMoney(row,'wb',false).sales,'RUB 金额缺失');
  assert.equal(chartAmount({wb_order_count:0},'wb','order:CNY'),0);
});
test('distinguish unsuccessful sync and missing amounts, never inject currency text into tooltip HTML',()=>{
  const failed=[{name:'wb:sales',lastError:'429'}];
  const row={...day,wb_order_currencies:[money('<img>',5)],wb_club_estimates:[]};
  assert.equal(tooltipMoney(row,'wb',true,failed).sales,'成交同步异常，暂无记录');
  assert.equal(tooltipMoney(row,'wb',true).order,'币种缺失');
  assert.equal(tooltipMoney(row,'wb',true).club,null);
  assert.equal(tooltipMoney({...day,wb_order_currencies:[]},'wb',true).order,'金额缺失');
});
