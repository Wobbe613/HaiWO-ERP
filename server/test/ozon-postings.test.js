import test from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../src/config.js';
import { fetchFboPostings, fetchFbsPostings } from '../src/connectors/ozon.js';

test('Ozon FBO and FBS pass the response cursor to page two and reject repeated rows', async context => {
  const previous = config.ozon;
  config.ozon = { baseUrl: 'https://example.invalid', clientId: '123', apiKey: 'test' };
  context.after(() => { config.ozon = previous; });
  let now = Date.now();
  context.mock.method(Date, 'now', () => { now += 4000; return now; });
  let repeat = false;
  context.mock.method(globalThis, 'fetch', async (_, options) => {
    const body = JSON.parse(options.body);
    assert.ok(['', 'next-page'].includes(body.cursor));
    const first = body.cursor === '';
    return Response.json({
      postings: [{ posting_number: first || repeat ? 'A' : 'B' }],
      has_next: first, cursor: first ? 'next-page' : ''
    });
  });
  for (const fetchOrders of [fetchFboPostings, fetchFbsPostings]) {
    repeat = false;
    const orders = await fetchOrders('2026-12-01T00:00:00Z', '2026-12-08T00:00:00Z');
    assert.deepEqual(orders.map(row => row.posting_number), ['A', 'B']);
    repeat = true;
    await assert.rejects(fetchOrders('2026-12-01T00:00:00Z', '2026-12-08T00:00:00Z'), /分页重复/);
  }
});
