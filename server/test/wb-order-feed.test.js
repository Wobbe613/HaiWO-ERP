import test from 'node:test';
import assert from 'node:assert/strict';
import { collectWbOrderFeed } from '../src/domain/wb-order-feed.js';

const now = Date.parse('2026-10-22T07:00:00Z');
test('single short page accepts an absent WB snapshot cursor and requests full 31 days', async () => {
  const snapshot = await collectWbOrderFeed(async body => {
    assert.deepEqual(body.selectedPeriod, { start: '2026-09-22T00:00:00+03:00', end: '2026-10-22T10:00:00.000+03:00' });
    return { data: { currency: 'RUB', snapshotTime: '', orders: [{ srid: 'one', createdAt: '2026-09-01' }] } };
  }, now);
  assert.equal(snapshot.snapshotTime, null);
  assert.equal(snapshot.rows.length, 1); // status-window history is retained; creation-date filtering belongs to the query.
});
test('pagination reuses snapshotTime and stops only at a short page', async () => {
  let calls = 0;
  const snapshotTime = '2026-10-22T07:00:00Z';
  const result = await collectWbOrderFeed(async body => {
    calls++;
    if (calls === 1) return { data: { currency: 'RUB', snapshotTime, orders: Array.from({ length: 1000 }, (_, i) => ({ srid: 's' + i })) } };
    assert.deepEqual(body.pagination, { limit: 1000, offset: 1000, snapshotTime });
    return { data: { currency: 'RUB', snapshotTime, orders: [{ srid: 'last' }] } };
  }, now);
  assert.equal(result.rows.length, 1001);
  assert.equal(calls, 2);
});
test('incomplete, changing, or duplicate snapshots are rejected before any cache write', async () => {
  for (const type of ['noCursor', 'changed', 'duplicate', 'currency', 'shape']) {
    let calls = 0;
    await assert.rejects(collectWbOrderFeed(async () => {
      calls++;
      if (type === 'shape') return { data: { currency: 'RUB' } };
      if (calls === 1) return { data: { currency: 'RUB', snapshotTime: type === 'noCursor' ? '' : '2026-10-22T07:00:00Z', orders: Array.from({ length: 1000 }, (_, i) => ({ srid: 's' + i })) } };
      return { data: { currency: type === 'currency' ? 'CNY' : 'RUB', snapshotTime: type === 'changed' ? '2026-10-22T08:00:00Z' : '', orders: [{ srid: type === 'duplicate' ? 's0' : 'last' }] } };
    }, now), /WB/);
  }
});
