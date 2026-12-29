import { statisticsLookback } from '../src/domain/wb-records.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mapWbOrder, mapWbSale } from '../src/domain/wb-records.js';

const raw = {
  srid: 'test-order-1', nmId: 1234567, barcode: '123453559000', techSize: '0',
  subject: 'Item', supplierArticle: 'seller-item', brand: 'Example',
  warehouseType: 'Склад продавца', warehouseName: 'Warehouse',
  date: '2026-10-20T12:30:00', lastChangeDate: '2026-10-21T09:00:00',
  totalPrice: 1887, priceWithDisc: 1547, finishedPrice: 1145,
};

test('WB orders use seller-discounted currency amounts without dividing by 100', () => {
  const order = mapWbOrder(raw);
  assert.equal(order.order_id, raw.srid);
  assert.equal(order.source_amount, 1547);
  assert.equal(order.price, 1547);
  assert.equal(order.currency, 'RUB');
  assert.equal(order.fulfillment, 'fbs');
  assert.equal(order.created_at, raw.date);
  const product = JSON.parse(order.products_json)[0];
  assert.equal(product.nmId, '1234567');
  assert.equal(product.size, '0');
  assert.equal(product.quantity, 1);
  assert.deepEqual(JSON.parse(order.raw_json), raw);
  assert.equal(mapWbOrder({ ...raw, priceWithDisc: undefined }).source_amount, 1887);
});

test('WB sale keeps seller price and buyer-paid turnover distinct', () => {
  const sale = mapWbSale({ ...raw, saleID: 'S12345' });
  assert.equal(sale.sale_id, 'S12345');
  assert.equal(sale.nm_id, '1234567');
  assert.equal(sale.size, '0');
  assert.equal(sale.price, 1547);
  assert.equal(sale.finished_price, 1145);
  assert.equal(sale.source_amount, 1145);
  assert.equal(sale.source_currency, 'RUB');
  assert.equal(sale.qty, 1);
  assert.equal(sale.is_return, 0);
  assert.equal(sale.is_cancel, 0);
});

test('real zero amounts are preserved and missing buyer price is not replaced by seller price', () => {
  assert.equal(mapWbOrder({ ...raw, priceWithDisc: 0 }).source_amount, 0);
  assert.equal(mapWbSale({ ...raw, saleID: 'S1', finishedPrice: 0 }).source_amount, 0);
  assert.equal(mapWbSale({ ...raw, saleID: 'S1', finishedPrice: undefined }).source_amount, null);
});

test('cancel flags are parsed as booleans and cancelDate is used for the event', () => {
  const cancelled = mapWbOrder({ ...raw, isCancel: 'true', cancelDate: '2026-10-21T08:00:00' });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.canceled_at, '2026-10-21T08:00:00');
  assert.equal(mapWbOrder({ ...raw, isCancel: 'false' }).status, 'new');
  assert.equal(mapWbSale({ ...raw, saleID: 'S1', isCancel: 'false', isReturn: 'false' }).is_cancel, 0);
  assert.equal(mapWbOrder({ ...raw, isCancel: true, cancelDate: '0001-01-01T00:00:00' }).canceled_at, raw.lastChangeDate);
});

test('R-prefixed sales and explicit return flags are excluded as returns, not cancellations', () => {
  const returned = mapWbSale({ ...raw, saleID: 'R12345', isReturn: 'false' });
  assert.equal(returned.is_return, 1);
  assert.equal(returned.is_cancel, 0);
  assert.equal(mapWbSale({ ...raw, saleID: 'S1', isReturn: '1' }).is_return, 1);
  assert.equal(mapWbSale({ ...raw, saleID: 'S1', isReturn: 'false' }).is_return, 0);
});

test('legacy nmID, size and odid stay compatible; invalid quantities default to one item', () => {
  const sale = mapWbSale({ ...raw, srid: undefined, odid: 123, nmId: undefined, nmID: 456, techSize: undefined, size: 'M', saleID: 'S1', quantity: -1 });
  assert.equal(sale.order_id, '123');
  assert.equal(sale.nm_id, '456');
  assert.equal(sale.size, 'M');
  assert.equal(sale.qty, 1);
  assert.equal(mapWbSale({ ...raw, saleID: 'S1', quantity: 2 }).qty, 2);
  assert.equal(mapWbOrder({ ...raw, srid: undefined, odid: 123 }).order_id, '123');
});

test('missing or malformed identifiers never manufacture unknown records', () => {
  for (const value of [null, undefined, {}, []]) assert.throws(() => mapWbOrder(value));
  for (const value of ['', 'unknown', {}, 0, false]) {
    assert.throws(() => mapWbOrder({ ...raw, srid: value }));
    assert.throws(() => mapWbSale({ ...raw, saleID: value }));
  }
  assert.throws(() => mapWbSale({ ...raw }));
});

test('WB statistics resume before the last successful Moscow day after an offline interval', () => {
  const now = new Date('2026-12-07T21:10:00Z');
  assert.equal(statisticsLookback(null, now), 90);
  assert.equal(statisticsLookback('2026-12-07T21:00:00Z', now), 2);
  assert.equal(statisticsLookback('2026-12-04T01:23:00Z', now), 6);
  assert.equal(statisticsLookback('2026-08-01T01:23:00Z', now), 90);
});
