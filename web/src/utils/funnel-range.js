export function funnelSelectionKey(params){
 return JSON.stringify([params.start,params.end,params.pastStart,params.pastEnd,params.skipDeleted==='1']);
}
export function funnelResponseMatches(params,response){
 const range=response?.range;if(!range)return false;
 return funnelSelectionKey(params)===funnelSelectionKey({start:range.start,end:range.end,pastStart:range.pastStart,pastEnd:range.pastEnd,skipDeleted:range.skipDeleted?'1':'0'});
}

export function initialFunnelDates(query, today) {
  const { start, end } = query;
  const valid = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  const shift = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
  const useRange = valid(start) && valid(end) && start <= end && end <= today && start >= shift(end, -30);
  const dates = useRange ? [start, end] : [shift(today, -6), today];
  const days = (Date.parse(dates[1]) - Date.parse(dates[0])) / 86400000 + 1;
  return { dates, pastDates: [shift(dates[0], -days), shift(dates[0], -1)] };
}

export function funnelPreset(query, today) {
  const { dates } = initialFunnelDates(query, today);
  if (dates[0] !== query.start || dates[1] !== query.end) return 7;
  const days = (Date.parse(dates[1]) - Date.parse(dates[0])) / 86400000 + 1;
  return query.rolling === '1' ? days : 0;
}

export function rollingFunnelDates(days, today) {
  const start = new Date(Date.parse(today) - (days - 1) * 86400000).toISOString().slice(0, 10);
  return initialFunnelDates({ start, end: today }, today);
}

export function funnelPollDelay(state, live, now = Date.now()) {
  if (state?.running) return 4000;
  if (state?.error) return 60000;
  if (!live) return 300000;
  const toMidnight = 86400000 - (now + 10800000) % 86400000;
  return Math.min(60000, toMidnight + 100);
}
