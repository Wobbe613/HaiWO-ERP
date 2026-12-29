export function scopePlatformData(data, platform, endpoint) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  const result = { ...data, platform };
  for (const key of ['rows','columns','recentOrders','lowStock','lowStockCounts','stockSummary','financeSummary','last_sync','latest_batches','sales','stocks','orders','runs','batches','last_sync']) {
    if (Array.isArray(result[key])) result[key] = result[key].filter(row => !row.platform || row.platform === platform);
  }
  if (Array.isArray(result.jobs)) result.jobs = result.jobs.filter(row => row.platform ? row.platform === platform : (row.name || row.job || '').startsWith(platform + ':') || (row.name || '').startsWith('rates:'));
  if (result.creds) result.creds = { [platform]: result.creds[platform] };
  if (result.platforms) result.platforms = { [platform]: result.platforms[platform] };
  if (endpoint === '/dashboard' && Array.isArray(data.trend)) {
    result.trend = data.trend.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => key === 'date' || key.startsWith(platform + '_'))));
    const today = data.today[platform];
    result.today = { [platform]: today, total_order_count: today.order_count, total_units: today.units,
      total_reporting_revenue: today.reporting_amount, currencies: data.today.currencies.filter(row => row.platform === platform) };
    if (platform !== 'wb') delete result.wb_order_coverage;
  }
  return result;
}
