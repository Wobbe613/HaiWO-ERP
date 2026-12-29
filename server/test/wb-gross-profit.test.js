import test from 'node:test';
import assert from 'node:assert/strict';
import { mapWbFinance, financeViewRow } from '../src/domain/wb-finance.js';
import { wbProfitReport } from '../src/domain/wb-gross-profit.js';

const costs = [{nm_id:'15', sku:'SKU', product_rub:10.25, freight_rub:3.10}];
function line(operation, values = {}) {
  const raw = {
    reportId:'1',rrdId:'1',rrDate:'2026-11-01',currency:'RUB',nmId:15,vendorCode:'sku',srid:'order',
    sellerOperName:operation,docTypeName:operation,quantity:0,forPay:0,deliveryService:0,
    penalty:0,deduction:0,paidStorage:0,paidAcceptance:0,additionalPayment:0,
    cashbackAmount:0,cashbackCommissionChange:0,paymentSchedule:0,...values
  };
  return financeViewRow(mapWbFinance(raw));
}

test('WB costs apply once per sold unit, including cross-period refund, reverse delivery and shared fees', () => {
  const rows = [
    line('Продажа',{quantity:2,forPay:'100.50',acquiringFee:5}),
    line('Доставка',{deliveryService:10}),
    line('Возврат',{quantity:1,forPay:50,rrDate:'2026-11-02'}),
    line('Доставка',{deliveryService:2,rrDate:'2026-11-02'}),
    line('Хранение',{srid:'warehouse',paidStorage:3}),
    line('Баллы',{cashbackAmount:-1}),
    line('Возмещение',{rebillLogisticCost:9,quantity:1}),
    line('Продажа',{currency:'CNY',quantity:1,forPay:88})
  ];
  const result = wbProfitReport(rows,costs);
  assert.equal(result.excluded,1);
  assert.equal(result.total.gross,11.80);
  assert.equal(result.total.after_fees,9.80);
  assert.equal(result.total.payable,36.50);
  assert.equal(result.order.find(o=>o.key==='order').gross,11.80);
  assert.equal(result.order.find(o=>!o.key).fees,3);
  assert.equal(result.week.find(o=>o.key==='2026-10-26').gross,63.80);
  assert.equal(result.day.find(o=>o.key==='2026-11-02').gross,-52);
  for(const key of ['order','day','week','month']) {
    assert.equal(result[key].reduce((sum,o)=>sum+Math.round(o.after_fees*100),0),980);
  }
});

test('a missing WB purchase price leaves affected gross and totals unknown while retaining freight', () => {
  const result = wbProfitReport([line('Продажа',{quantity:1,forPay:50})],[{...costs[0],product_rub:null}]);
  assert.equal(result.total.freight,3.1);
  assert.equal(result.total.gross,null);
  assert.equal(result.month[0].after_fees,null);
  assert.equal(result.total.payable,50);
  assert.deepEqual(result.missingSkus,['sku']);
  assert.equal(wbProfitReport([],costs).total,null);
});
