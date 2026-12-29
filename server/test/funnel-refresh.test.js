import test from 'node:test';
import assert from 'node:assert/strict';
import { createWbFunnelSync, funnelExpired } from '../src/domain/funnel-refresh.js';
import { funnelRange } from '../src/domain/wb-funnel.js';

test('Moscow midnight invalidates snapshots from before the trading day closed', () => {
  const now = Date.parse('2026-12-08T21:00:01Z');
  assert.equal(funnelExpired('2026-12-08', '2026-12-08T20:59:59Z', now), true);
  assert.equal(funnelExpired('2026-12-08', '2026-12-08T21:00:00Z', now), false);
  assert.equal(funnelExpired('2026-12-09', '2026-12-08T21:00:00Z', now + 600000), true);
});

function fixture() {
  const cache = new Map(), calls = [];
  const sync = createWbFunnelSync({
    cached: key => structuredClone(cache.get(key)),
    save: (key, value) => cache.set(key, structuredClone(value)),
    post: async ({ selectedPeriod, pastPeriod }) => {
      calls.push(selectedPeriod);
      if (selectedPeriod.start === sync.failDate && selectedPeriod.start === selectedPeriod.end) throw new Error('offline');
      const selected = { period: selectedPeriod, orderCount: 15 };
      const past = { period: pastPeriod, orderCount: 13 };
      return { data: { currency: 'RUB', products: [{ product: { nmId: 1 }, statistic: { selected, past } }] } };
    }
  });
  return { cache, calls, sync };
}

test('different periods share the queue without cancelling, duplicate requests share one task', async () => {
  const { cache, calls, sync } = fixture();
  const week = funnelRange(), yesterday = funnelRange({ start: week.pastEnd, end: week.pastEnd });
  const first = sync.start(week);
  assert.equal(sync.start(week), first);
  await Promise.all([first, sync.start(yesterday)]);
  const result = cache.get(JSON.stringify(week));
  assert.equal(result.currentDays.length, 7);
  assert.equal(result.pastDays.length, 7);
  assert.equal(calls[1].start, yesterday.start);
  assert.equal(result.currentDays.at(-1).date, week.end);
  assert.equal(cache.get(JSON.stringify(yesterday)).pastDays[0].values.orderCount, 13);
  assert.equal(sync.states.get(JSON.stringify(week)).error, null);
});

test('latest day is saved first and a failed refresh retains available curves', async () => {
  const { cache, sync } = fixture();
  const range = funnelRange(), key = JSON.stringify(range);
  sync.failDate = new Date(Date.parse(range.end) - 86400000).toISOString().slice(0,10);
  await sync.start(range);
  assert.deepEqual(cache.get(key).currentDays.map(d => d.date), [range.end]);
  assert.equal(sync.states.get(key).error, 'offline');
  sync.failDate = null;
  await sync.start(range);
  sync.failDate = range.end;
  await sync.start(range, true);
  assert.equal(sync.states.get(key).error, 'offline');
  assert.equal(cache.get(key).currentDays.length, 7);
  assert.equal(cache.get(key).pastDays.length, 7);
});
