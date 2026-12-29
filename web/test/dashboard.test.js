import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyMetrics, summarizeDays, dailyCsv, csvCell, cnyToRubRate, cnyToRubSpotBuyRate, formatOrderAmounts, wbOrderCoverageContains } from '../src/utils/dashboard.js';

const trend = [
  { date: '2026-10-20', wb_order_count: 3, ozon_order_count: 2, wb_units: 4, ozon_units: 1, wb_sales_rows: 1, ozon_sales_rows: 1, wb_revenue: 100, ozon_revenue: 20, wb_order_currencies: [{ currency: 'RUB', amount: 2500 }], ozon_order_currencies: [{ currency: 'RUB', amount: 1500 }] },
  { date: '2026-10-21', wb_order_count: 0, ozon_order_count: 0, wb_units: 0, ozon_units: 0, wb_sales_rows: 0, ozon_sales_rows: 0, wb_revenue: 0, ozon_revenue: 0 },
];
trend[0].wb_sales_currencies = [{currency:'RUB',amount:1200}];
trend[0].ozon_sales_currencies = [{currency:'RUB',amount:300}];
test('platform filter controls daily metrics, totals and export input consistently', () => {
  const all = dailyMetrics(trend);
  assert.deepEqual(summarizeDays(all), { orderedUnits: 5, orders: 5, wbOrders: 3, ozonOrders: 2, warehouseOrders:0, sellerOrders:0, otherOrders:5, orderCurrencies: [{ currency: 'RUB', amount: 4000 }], orderAmountMissing: false, units: 5, salesRows: 2, revenue: 120, saleRub:1500 });
  const ozon = dailyMetrics(trend, 'ozon');
  assert.equal(ozon[0].wbOrders, null);
  assert.deepEqual(summarizeDays(ozon), { orderedUnits: 2, orders: 2, wbOrders: null, ozonOrders: 2, warehouseOrders:0, sellerOrders:0, otherOrders:2, orderCurrencies: [{ currency: 'RUB', amount: 1500 }], orderAmountMissing: false, units: 1, salesRows: 1, revenue: 20, saleRub:300 });
});

test('fulfillment breakdown sums the chosen dates and keeps WB and Ozon separate in totals and CSV', () => {
  const input = [
    {...trend[0], wb_order_fbo_count:1, wb_order_fbs_count:2, ozon_order_fbo_count:2, ozon_order_fbs_count:0},
    {...trend[1], wb_order_count:4, wb_order_fbo_count:2, wb_order_fbs_count:1, ozon_order_count:5, ozon_order_fbo_count:1, ozon_order_fbs_count:4},
  ];
  for (const [platform, expected] of [['wb',[7,3,3,1]], ['ozon',[7,3,4,0]], ['all',[14,6,7,1]]]) {
    const rows=dailyMetrics(input,platform), sum=summarizeDays(rows);
    assert.deepEqual([sum.orders,sum.warehouseOrders,sum.sellerOrders,sum.otherOrders],expected);
    for (const row of rows) assert.equal(row.orders,row.warehouseOrders+row.sellerOrders+row.otherOrders);
    const csv=dailyCsv(rows,platform==='all'?undefined:platform);
    assert.ok(csv.includes(platform==='wb'?'FBW 订单':platform==='ozon'?'FBO 订单':'FBW/FBO 订单'));
    assert.ok(csv.split('\r\n')[1].endsWith(platform==='wb'?'"1","2","0"':platform==='ozon'?'"2","0","0"':'"3","2","0"'));
  }
});
test('no sales and missing exchange rates remain unknown; genuine zero remains zero', () => {
  assert.equal(summarizeDays(dailyMetrics([trend[1]])).revenue, null);
  assert.equal(summarizeDays(dailyMetrics([{ ...trend[0], wb_revenue: null }])).revenue, null);
  assert.equal(summarizeDays(dailyMetrics([{ ...trend[0], wb_revenue: 0, ozon_revenue: 0 }])).revenue, 0);
});
test('CSV preserves blanks, Chinese text, quotes and safe spreadsheet cell values', () => {
  const csv = dailyCsv(dailyMetrics(trend, 'ozon'));
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('成交销售额（RUB）'));
  assert.ok(csv.includes('"2026-10-20","2","","2","RUB 1,500.00","1","300.00","1"'));
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  assert.equal(csvCell('=1+1'), '"\'=1+1"');
});

test('inverse rate shows rubles per yuan without changing the stored money conversion', () => {
  const rate = { base_currency: 'RUB', quote_currency: 'CNY', unit: 100, conversion_rate: 8.14 };
  assert.equal(cnyToRubRate(rate), 100 / 8.14);
  assert.equal(rate.conversion_rate, 8.14);
  for (const value of [null, { conversion_rate: 0 }, { conversion_rate: -1 }, { conversion_rate: 'invalid' }, { conversion_rate: 8, unit: 0 }, { conversion_rate: 8, quote_currency: 'USD' }]) assert.equal(cnyToRubRate(value), null);
});

test('BOC spot-buy inverse stays distinct from the BOC conversion rate and preserves the quote', () => {
  const rate = { base_currency: 'RUB', quote_currency: 'CNY', unit: 100, conversion_rate: 8.14, spot_buy: 7.74, cash_buy: 7.44, spot_sell: 8.06 };
  assert.equal(cnyToRubRate(rate), 100 / 8.14);
  assert.equal(cnyToRubSpotBuyRate(rate), 100 / 7.74);
  assert.notEqual(cnyToRubSpotBuyRate(rate), cnyToRubRate(rate));
  assert.equal(rate.spot_buy, 7.74);
  assert.equal(rate.conversion_rate, 8.14);
  for (const value of [null, {}, { spot_buy: 0 }, { spot_buy: -1 }, { spot_buy: 'invalid' }, { spot_buy: 7.74, unit: 0 }, { spot_buy: 7.74, base_currency: 'USD' }, { spot_buy: 7.74, quote_currency: 'USD' }]) assert.equal(cnyToRubSpotBuyRate(value), null);
});

test('WB source claims require complete date coverage, not just an overlapping snapshot', () => {
  const coverage = { dateFrom: '2026-09-22', dateTo: '2026-10-22', records: 0, snapshotTime: null };
  assert.equal(wbOrderCoverageContains(coverage, { start: '2026-10-16', end: '2026-10-22' }), true);
  assert.equal(wbOrderCoverageContains(coverage, { start: '2026-09-22', end: '2026-10-22' }), true);
  assert.equal(wbOrderCoverageContains(coverage, { start: '2026-09-21', end: '2026-10-22' }), false);
  assert.equal(wbOrderCoverageContains(coverage, { start: '2026-10-16', end: '2026-10-23' }), false);
  assert.equal(wbOrderCoverageContains(null, { start: '2026-10-16', end: '2026-10-22' }), false);
  assert.equal(wbOrderCoverageContains(coverage, { start: '2026-10-22', end: '2026-10-16' }), false);
  assert.equal(wbOrderCoverageContains({ dateFrom: '2026-02-30', dateTo: '2026-10-22' }, { start: '2026-10-16', end: '2026-10-22' }), false);
});

test('order amounts remain grouped by currency and separate from completed sales', () => {
  const rows = dailyMetrics([trend[0], { ...trend[0], date: '2026-10-21', wb_order_currencies: [{ currency: 'CNY', amount: 50 }], ozon_order_currencies: [{ currency: 'RUB', amount: 300 }] }]);
  const summary = summarizeDays(rows);
  assert.equal(summary.orders, summary.wbOrders + summary.ozonOrders);
  assert.deepEqual(summary.orderCurrencies, [{ currency: 'CNY', amount: 50 }, { currency: 'RUB', amount: 4300 }]);
  assert.equal(formatOrderAmounts(summary.orderCurrencies), 'CNY 50.00 · RUB 4,300.00');
  assert.equal(summary.revenue, 240);
});

test('incomplete order amounts never appear as a complete subtotal; real zero is kept', () => {
  const missing = summarizeDays(dailyMetrics([
    { ...trend[0], wb_order_currencies: [{ currency: 'RUB', amount: null }] },
    { ...trend[0], date: '2026-10-21' },
  ]));
  assert.equal(missing.orderAmountMissing, true);
  assert.equal(missing.orderCurrencies[0].amount, null);
  assert.equal(formatOrderAmounts(missing.orderCurrencies, missing.orderAmountMissing), '—');
  const absent = summarizeDays(dailyMetrics([{ ...trend[0], wb_order_currencies: undefined }]));
  assert.equal(absent.orderAmountMissing, true);
  assert.equal(formatOrderAmounts([{ currency: 'RUB', amount: 0 }]), 'RUB 0.00');
});
