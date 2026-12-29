const DAY = 86400000;
const moscowIso = time => new Date(time + 3 * 3600000).toISOString().slice(0, -1) + '+03:00';

/** Collect one complete status-date window before replacing the local order snapshot. */
export async function collectWbOrderFeed(request, now = Date.now()) {
  const end = moscowIso(now);
  const start = moscowIso(now - 30 * DAY).slice(0, 10) + 'T00:00:00+03:00';
  const rows = [];
  const seen = new Set();
  const limit = 1000;
  let snapshotTime = null;
  let currency = null;
  for (let page = 0; page < 200; page++) {
    const pagination = { limit, offset: rows.length };
    if (snapshotTime) pagination.snapshotTime = snapshotTime;
    const response = await request({ selectedPeriod: { start, end }, pagination });
    const data = response?.data;
    if (!data || !Array.isArray(data.orders) || data.orders.length > limit
      || typeof data.currency !== 'string' || !/^[A-Z]{3}$/.test(data.currency)) {
      throw new Error('WB 实时订单响应结构无效，保留原快照');
    }
    if (currency && currency !== data.currency) throw new Error('WB 实时订单分页币种发生变化，保留原快照');
    currency = data.currency;
    const responseSnapshot = data.snapshotTime || null;
    if (responseSnapshot && (typeof responseSnapshot !== 'string' || !Number.isFinite(Date.parse(responseSnapshot)))) {
      throw new Error('WB 实时订单快照时间无效');
    }
    if (page === 0) snapshotTime = responseSnapshot;
    else if (responseSnapshot && responseSnapshot !== snapshotTime) throw new Error('WB 实时订单分页快照发生变化，保留原快照');
    for (const row of data.orders) {
      if (!row || typeof row.srid !== 'string' || !row.srid.trim() || seen.has(row.srid)) {
        throw new Error('WB 实时订单分页存在缺失或重复单号，保留原快照');
      }
      seen.add(row.srid);
      rows.push(row);
    }
    if (data.orders.length < limit) return { rows, currency, snapshotTime, dateFrom: start.slice(0, 10), dateTo: end.slice(0, 10) };
    if (!snapshotTime) throw new Error('WB 实时订单分页缺少固定快照时间，保留原快照');
  }
  throw new Error('WB 实时订单分页超过保护上限，保留原快照');
}
