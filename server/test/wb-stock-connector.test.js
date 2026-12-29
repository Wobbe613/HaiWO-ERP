import test from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../src/config.js';
import { fetchStocks } from '../src/connectors/wildberries.js';

test('WB inventory accepts confirmed empty warehouses and rejects malformed successful responses', async context => {
  const previousToken = config.wb.token;
  config.wb.token = 'test-token';
  context.after(() => { config.wb.token = previousToken; });
  let now = Date.now();
  context.mock.method(Date, 'now', () => { now += 60000; return now; });

  const platformStock = { nmId: 1, chrtId: 11, warehouseId: 3, quantity: 42 };
  const sellerStock = { nmId: 2, chrtId: 12, warehouseId: 4, quantity: 12 };
  for (const [platformRows, sellerRows, expected] of [
    [[platformStock], null, [{ ...platformStock, _erpWarehouseType: 'wb_warehouse' }]],
    [null, [sellerStock], []],
    [null, null, []],
  ]) {
    const paths = [];
    const fetchMock = context.mock.method(globalThis, 'fetch', async url => {
      paths.push(new URL(url).pathname);
      const rows = url.endsWith('/seller-warehouses') ? sellerRows : platformRows;
      return rows === null ? new Response(null, { status: 204 })
        : new Response(JSON.stringify({ data: { items: rows } }), { status: 200 });
    });
    assert.deepEqual(await fetchStocks(), expected);
    assert.deepEqual(paths, [
      '/api/analytics/v1/stocks-report/wb-warehouses',

    ]);
    fetchMock.mock.restore();
  }

  context.mock.method(globalThis, 'fetch', async () => new Response('null', { status: 200 }));
  await assert.rejects(fetchStocks(), /缺少库存明细数组/);
});
