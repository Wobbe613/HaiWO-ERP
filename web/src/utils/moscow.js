export function moscowToday(now = Date.now()) {
  return new Date(now + 3 * 3600000).toISOString().slice(0, 10);
}

export function moscowTime(value) {
  if (!value) return '—';
  const local = String(value).replace(' ', 'T');
  const source = /(?:Z|[+-]\d{2}:\d{2})$/i.test(local) ? local : local + '+03:00';
  const stamp = Date.parse(source);
  if (!Number.isFinite(stamp)) return '—';
  return new Date(stamp + 3 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
}
