import { ref, onMounted, onBeforeUnmount, nextTick, watch } from 'vue';
import { useRoute } from 'vue-router';
import { workspace } from '../workspace.js';
import { api } from '../api.js';
import { moscowToday } from './moscow.js';
import { initialFunnelDates, funnelPreset, rollingFunnelDates, funnelPollDelay, funnelSelectionKey, funnelResponseMatches } from './funnel-range.js';

export const shift = (date, n) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);

export function useFunnel(platform, draw, reset) {
  const route = useRoute();
  const today = moscowToday();
  const initial = initialFunnelDates(route.query, today);
  const dates = ref(initial.dates), pastDates = ref(initial.pastDates);
  const includeDeleted = ref(true), data = ref(null), error = ref(''), loading = ref(false);
  const read = platform === 'wb' ? api.wbFunnel : api.ozonFunnel;
  const refresh = platform === 'wb' ? api.syncWbFunnel : api.syncOzonFunnel;
  let rolling = funnelPreset(route.query, today);
  let timer, request, disposed = false, loadedKey = '';

  function params() {
    return {
      start: dates.value[0], end: dates.value[1],
      pastStart: pastDates.value[0], pastEnd: pastDates.value[1],
      skipDeleted: includeDeleted.value ? '0' : '1'
    };
  }
  function setDates(range) {
    dates.value = range.dates;
    pastDates.value = range.pastDates;
  }
  async function load(force = false) {
    if (disposed || workspace.value !== platform) return;
    const day = moscowToday();
    if (rolling && dates.value[1] !== day) setDates(rollingFunnelDates(rolling, day));
    clearTimeout(timer);
    request?.abort();
    const current = new AbortController(), selection = params(), key = funnelSelectionKey(selection);
    request = current;
    loading.value = true;
    error.value = '';
    if (key !== loadedKey) {
      data.value = null;
      loadedKey = key;
      reset();
    }
    try {
      if (force === true) await refresh(selection);
      if (current.signal.aborted) return;
      const result = await read(selection, { signal: current.signal });
      if (current.signal.aborted || key !== funnelSelectionKey(params())) return;
      if (!funnelResponseMatches(selection, result)) throw new Error('返回数据与所选日期不一致，请重新同步');
      data.value = result;
      await nextTick();
      if (!current.signal.aborted) draw();
    } catch (e) {
      if (!current.signal.aborted) error.value = e.message;
    } finally {
      if (request === current && !disposed) {
        loading.value = false;
        const state = error.value ? { error: true } : data.value?.state;
        const delay = rolling && day !== moscowToday() ? 0 : funnelPollDelay(state, rolling || selection.end === day);
        timer = setTimeout(load, delay);
      }
    }
  }
  function changeDates() {
    rolling = 0;
    const [start, end] = dates.value;
    const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
    pastDates.value = [shift(start, -days), shift(start, -1)];
    load();
  }
  function changeComparison() {
    rolling = 0;
    load();
  }
  function quick(days) {
    rolling = days;
    setDates(rollingFunnelDates(days, moscowToday()));
    load();
  }
  function resume() {
    if (!document.hidden) load();
  }
  watch(() => route.query, query => {
    if (route.name !== 'sales-analytics') return;
    rolling = funnelPreset(query, moscowToday());
    setDates(initialFunnelDates(query, moscowToday()));
    load();
  });
  onMounted(() => {
    if (workspace.value !== platform) return;
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    load();
  });
  onBeforeUnmount(() => {
    disposed = true;
    clearTimeout(timer);
    request?.abort();
    document.removeEventListener('visibilitychange', resume);
    window.removeEventListener('online', resume);
  });
  return { dates, pastDates, includeDeleted, data, error, loading, params, quick, changeDates, changeComparison, load: () => load(), sync: () => load(true) };
}
