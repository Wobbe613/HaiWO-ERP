import { moscowDay } from './moscow.js';
import { collectFunnel, funnelValues, sumFunnel } from './wb-funnel.js';

export function funnelExpired(end, at, now = Date.now()) {
  const age = now - Date.parse(at);
  if (!Number.isFinite(age)) return true;
  const today = moscowDay(new Date(now).toISOString());
  // An open-day snapshot cannot stand in for the final day after midnight.
  if (end < today && moscowDay(at) <= end) return true;
  return age >= (end === today ? 600000 : 7200000);
}

const shift = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
const dayKey = (date, range) => 'day:' + date + ':' + range.skipDeleted;

export function createWbFunnelSync({ cached, save, post }) {
  const states = new Map();
  const active = new Map();
  let queue = Promise.resolve();
  // Yield the shared rate-limited queue between days so another period can
  // fetch its summary without cancelling the original period's remaining days.
  function collect(range) {
    const next = queue.then(() => collectFunnel(post, range));
    queue = next.catch(() => {});
    return next;
  }

  async function refresh(range, state, force) {
    const key = JSON.stringify(range);
    const report = await collect(range);
    const data = { range, report, currentDays: [], pastDays: [], synced_at: new Date().toISOString() };
    state.completed = 1;
    if (range.days > 7) return save(key, data);

    const dates = start => Array.from({ length: range.days }, (_, i) => shift(start, i));
    const current = dates(range.start), past = dates(range.pastStart);
    const existing = cached(key);
    const entries = new Map([...(existing?.currentDays || []), ...(existing?.pastDays || [])].map(e => [e.date, e]));
    function storeDay(date, source, period) {
      const values = sumFunnel(source.products.map(row => funnelValues(row.statistic[period])));
      const entry = { date, values, at: new Date().toISOString() };
      entries.set(date, entry);
      save(dayKey(date, range), entry);
    }
    function publish() {
      const curve = days => days.map(date => entries.get(date)).filter(Boolean);
      data.currentDays = curve(current);
      data.pastDays = curve(past);
      save(key, data);
    }
    if (range.days === 1) {
      storeDay(range.start, report, 'selected');
      storeDay(range.pastStart, report, 'past');
      state.completed = state.total;
      return publish();
    }
    const days = [...new Set([...current.toReversed(), ...past.toReversed()])];
    const today = moscowDay(data.synced_at);
    state.total = days.length + 1;
    for (const date of days) {
      const entry = cached(dayKey(date, range));
      if (entry?.date === date) entries.set(date, entry);
    }
    publish();
    for (const date of days) {
      const entry = cached(dayKey(date, range)) || entries.get(date);
      if (force || !entry || date === today || funnelExpired(date, entry.at)) {
        state.note = '同步每日漏斗 ' + date;
        const prior = shift(date, -1);
        const daily = await collect({ ...range, start: date, end: date, pastStart: prior, pastEnd: prior, days: 1 });
        storeDay(date, daily, 'selected');
        publish();
      } else if (entry.at !== entries.get(date)?.at) {
        entries.set(date, entry);
        publish();
      }
      state.completed++;
    }
  }

  function start(range, force = false) {
    const key = JSON.stringify(range);
    if (active.has(key)) return active.get(key);
    const state = { running: true, error: null, note: '同步周期汇总', completed: 0, total: range.days <= 7 ? 1 + range.days * 2 : 1 };
    states.set(key, state);
    const task = refresh(range, state, force)
      .catch(error => { state.error = error.message; })
      .finally(() => {
        state.running = false;
        state.endedAt = Date.now();
        active.delete(key);
      });
    active.set(key, task);
    return task;
  }
  return { start, states };
}
