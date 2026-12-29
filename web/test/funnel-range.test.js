import { initialFunnelDates, rollingFunnelDates, funnelPreset, funnelPollDelay } from '../src/utils/funnel-range.js';
import { moscowTime, moscowToday } from '../src/utils/moscow.js';
import test from 'node:test';import assert from 'node:assert/strict';
import {funnelSelectionKey,funnelResponseMatches} from '../src/utils/funnel-range.js';
test('yesterday and last seven days cannot share a selection key or accept one another responses',()=>{
 const yesterday={start:'2026-11-01',end:'2026-11-01',pastStart:'2026-10-31',pastEnd:'2026-10-31',skipDeleted:'0'};
 const week={start:'2026-10-27',end:'2026-11-02',pastStart:'2026-10-20',pastEnd:'2026-10-26',skipDeleted:'0'};
 assert.notEqual(funnelSelectionKey(week),funnelSelectionKey(yesterday));
 assert.equal(funnelResponseMatches(week,{range:{...yesterday,skipDeleted:false}}),false);
 assert.equal(funnelResponseMatches(week,{range:{...week,skipDeleted:false}}),true);
 assert.equal(funnelResponseMatches(week,{range:{...week,skipDeleted:true}}),false);
 assert.equal(funnelResponseMatches(week,null),false);
});

test('sales analytics opens on the dashboard period with an equal previous period in Moscow', () => {
  const today = moscowToday(Date.parse('2026-12-07T21:00:00Z'));
  assert.equal(today, '2026-12-08');
  assert.equal(moscowTime('2026-12-07T21:00:00Z'), '2026-12-08 00:00:00');
  assert.equal(moscowTime('2026-12-07T23:00:00'), '2026-12-07 23:00:00');
  assert.deepEqual(initialFunnelDates({start:'2026-12-01',end:'2026-12-07'},today), {
    dates:['2026-12-01','2026-12-07'], pastDates:['2026-11-24','2026-11-30']
  });
});

test('Moscow midnight rolls presets and their previous periods, but leaves explicitly chosen dates fixed', () => {
  const before = Date.parse('2026-12-08T20:59:59Z');
  const today = moscowToday(before + 1000);
  const query = { start: '2026-12-02', end: '2026-12-08' };
  assert.equal(funnelPreset(query, today), 0);
  assert.equal(funnelPreset({}, today), 7);
  const days = funnelPreset({ ...query, rolling: '1' }, today);
  assert.deepEqual(rollingFunnelDates(days, today), {
    dates: ['2026-12-03', '2026-12-09'], pastDates: ['2026-11-26', '2026-12-02']
  });
  assert.deepEqual(rollingFunnelDates(1, today).dates, [today, today]);
  assert.deepEqual(rollingFunnelDates(30, today).dates, ['2026-11-10', today]);
  assert.equal(funnelPollDelay({}, true, before), 1100);
  assert.equal(funnelPollDelay({ running: true }, false), 4000);
  assert.equal(funnelPollDelay({ error: true }, false), 60000);
  assert.equal(funnelPollDelay({}, false), 300000);
});
