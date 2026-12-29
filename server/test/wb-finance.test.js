import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWbFinanceJson, mapWbFinance, financeViewRow, summarizeFinance } from '../src/domain/wb-finance.js';

test('finance IDs keep exact int64 digits, including a valid integer request cursor', () => {
  const data = parseWbFinanceJson('[{"reportId":9007199254740997,"rrdId":9007199254740999,"forPay":"123.45"}]');
  assert.equal(data[0].reportId, '9007199254740997');
  assert.equal(data[0].rrdId, '9007199254740999');
  assert.equal(JSON.stringify({ rrdId: JSON.rawJSON(data[0].rrdId) }), '{"rrdId":9007199254740999}');
});
test('realization amounts use sale minus return and keep deductions separate', () => {
  const row = { reportId: '100', rrdId: '123', rrDate: '2026-10-20', docTypeName: 'Продажа', forPay: '123.45', deliveryService: '20' };
  assert.equal(mapWbFinance(row).amount, 123.45);
  assert.equal(mapWbFinance({ ...row, docTypeName: 'Возврат' }).amount, -123.45);
  assert.equal(mapWbFinance({ ...row, docTypeName: 'unknown' }).amount, null);
  assert.equal(mapWbFinance({ ...row, docTypeName: 'Возврат', forPay: '-10' }).amount, 10);
  assert.equal(JSON.parse(mapWbFinance(row).raw_json).deliveryService, '20');
  assert.equal(mapWbFinance(row).txn_id, 'wb:daily:report:100:rrd:123');
});
test('missing IDs or invalid money fail before database writes', () => {
  assert.throws(() => mapWbFinance({ forPay: 1 }));
  assert.throws(() => mapWbFinance({ reportId: 1, rrdId: 2, forPay: 'invalid' }));
  assert.equal(mapWbFinance({ reportId: 1, rrdId: 2, docTypeName: 'Продажа', forPay: '0' }).amount, 0);
});

test('financial view groups currencies and fees without inventing balance or net payout', () => {
  const raw = { reportId: '1', rrdId: '2', rrDate: '2026-10-20', currency: 'RUB', docTypeName: 'Продажа',
    forPay: '100', deliveryService: '20', paidStorage: '3', penalty: '1', deduction: '2', paidAcceptance: '0', additionalPayment: '4' };
  const row = financeViewRow(mapWbFinance(raw));
  assert.equal(row.delivery, 20);
  assert.equal(row.storage, 3);
  const summary = summarizeFinance([row, financeViewRow(mapWbFinance({ ...raw, rrdId: '3', docTypeName: 'Возврат', forPay: '25' }))]);
  assert.equal(summary[0].goods_settlement, 75);
  assert.equal(summary[0].delivery, 40);
  assert.equal(summary[0].storage, 6);
  assert.equal(summary[0].balance, undefined);
  assert.equal(summarizeFinance([row, { ...row, currency: 'CNY' }]).length, 2);
});
