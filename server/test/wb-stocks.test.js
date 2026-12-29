import test from 'node:test';
import assert from 'node:assert/strict';
import { wbStockItems, aggregateWbStocks } from '../src/domain/wb-stocks.js';

test('nested WB inventory response is read as an array and malformed shapes fail', () => {
  const rows = [{ nmId: 1, chrtId: 11, warehouseId: 3, quantity: 5 }];
  assert.equal(wbStockItems({ data: { items: rows } }), rows);
  assert.deepEqual(wbStockItems({ data: { items: [] } }), []);
  assert.throws(() => wbStockItems({ data: { error: 'unknown' } }));
});
test('sizes in the same warehouse are added, while different warehouses stay separate', () => {
  const stocks = aggregateWbStocks([
    { nmId: 1, chrtId: 11, warehouseId: 3, quantity: 5 },
    { nmId: 1, chrtId: 12, warehouseId: 3, quantity: 7 },
    { nmId: 1, chrtId: 11, warehouseId: 4, quantity: 2 },
  ]);
  assert.equal(stocks.length, 2);
  assert.equal(stocks[0].nm_id, '1');
  assert.equal(stocks[0].sku, null);
  assert.equal(stocks[0].qty_available, 12);
  assert.equal(stocks[1].qty_available, 2);
});
test('zero stock is preserved and invalid quantity or identity fails before writing', () => {
  assert.equal(aggregateWbStocks([{ nmID: 2, quantity: 0 }])[0].qty_available, 0);
  assert.throws(() => aggregateWbStocks([{ quantity: 4 }]));
  assert.throws(() => aggregateWbStocks([{ nmId: 2, quantity: 'invalid' }]));
  assert.throws(() => aggregateWbStocks([{ nmId: 2 }]));
  assert.throws(() => aggregateWbStocks([{ nmId: 2, quantity: -1 }]));
  assert.equal(aggregateWbStocks([{ nmId: 2, quantity: 5, inWayToClient: 9, inWayFromClient: 7 }])[0].qty_available, 5);
});
