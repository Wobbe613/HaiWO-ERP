export const platformsFor = platform => platform === 'all' ? ['wb', 'ozon'] : [platform];

export function fulfillmentOrders(row, platform) {
  const warehouseOrders = Number(row[`${platform}_order_fbo_count`] || 0);
  const sellerOrders = Number(row[`${platform}_order_fbs_count`] || 0);
  const otherOrders = Math.max(0, Number(row[`${platform}_order_count`] || 0) - warehouseOrders - sellerOrders);
  return { warehouseOrders, sellerOrders, otherOrders };
}

// Keep source RUB amounts independent from the CNY conversion and other currencies.
export function dailyRubValues(row,platform){
  const amount=items=>{
    const rub=(items || []).filter(item=>item.currency==='RUB');
    return !rub.length || rub.some(item=>item.amount==null || !Number.isFinite(Number(item.amount)))?null:rub.reduce((sum,item)=>sum+Number(item.amount),0);
  };
  return {orders:Number(row[`${platform}_order_count`] || 0),
    orderRub:Number(row[`${platform}_order_count`] || 0)===0?0:amount(row[`${platform}_order_currencies`]),
    saleRub:amount(row[`${platform}_sales_currencies`])};
}

function inverseBocRate(rate, field) {
  if (!rate || (rate.base_currency && rate.base_currency !== 'RUB')
    || (rate.quote_currency && rate.quote_currency !== 'CNY')) return null;
  const amount = Number(rate[field]);
  const unit = Number(rate.unit ?? 1);
  return Number.isFinite(amount) && amount > 0 && Number.isFinite(unit) && unit > 0 ? unit / amount : null;
}

export const cnyToRubRate = rate => inverseBocRate(rate, 'conversion_rate');
export const cnyToRubSpotBuyRate = rate => inverseBocRate(rate, 'spot_buy');

export function wbOrderCoverageContains(coverage, range) {
  const day = value => {
    if (typeof value !== 'string') return null;
    const text = value.slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(Date.parse(text))
      && new Date(text).toISOString().slice(0, 10) === text ? text : null;
  };
  const from = day(coverage?.dateFrom);
  const to = day(coverage?.dateTo);
  const start = day(range?.start);
  const end = day(range?.end);
  return Boolean(from && to && start && end && from <= start && start <= end && end <= to);
}

function mergeCurrencyAmounts(items) {
  const currencies = new Map();
  for (const item of items) {
    if (!item?.currency) continue;
    const currency = String(item.currency).toUpperCase();
    const previous = currencies.has(currency) ? currencies.get(currency) : 0;
    const amount = item.amount == null ? null : Number(item.amount);
    currencies.set(currency, previous == null || amount == null || !Number.isFinite(amount) ? null : previous + amount);
  }
  return [...currencies].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => a.currency.localeCompare(b.currency));
}

export function formatOrderAmounts(items, incomplete = false) {
  if (incomplete || !items?.length || items.some(item => !item?.currency || item.amount == null || !Number.isFinite(Number(item.amount)))) return '—';
  return items.map(item => `${item.currency} ${Number(item.amount).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`).join(' · ');
}

export function dailyMetrics(trend, platform = 'all') {
  const platforms = platformsFor(platform);
  return trend.map(row => {
    const salesRows = platforms.reduce((sum, key) => sum + Number(row[`${key}_sales_rows`] || 0), 0);
    const amounts = platforms.map(key => row[`${key}_revenue`]);
    const rubAmounts = platforms.filter(key => Number(row[`${key}_sales_rows`] || 0) > 0).map(key => dailyRubValues(row, key).saleRub);
    const orderCurrencyRows = platforms.flatMap(key => row[`${key}_order_currencies`] || []);
    const orderAmountMissing = platforms.some(key => Number(row[`${key}_order_count`] || 0) > 0
      && (!Array.isArray(row[`${key}_order_currencies`]) || !row[`${key}_order_currencies`].length
        || row[`${key}_order_currencies`].some(item => !item?.currency || item.amount == null || !Number.isFinite(Number(item.amount)))));
    return {
      date: row.date,
      orderedUnits: platforms.reduce((sum, key) => sum + Number(row[`${key}_order_units`] ?? row[`${key}_order_count`] ?? 0), 0),
      orders: platforms.reduce((sum, key) => sum + Number(row[`${key}_order_count`] || 0), 0),
      wbOrders: platform === 'ozon' ? null : Number(row.wb_order_count || 0),
      ozonOrders: platform === 'wb' ? null : Number(row.ozon_order_count || 0),
      ...Object.fromEntries(['warehouseOrders', 'sellerOrders', 'otherOrders'].map(field => [field,
        platforms.reduce((sum, key) => sum + fulfillmentOrders(row, key)[field], 0)])),
      orderCurrencies: mergeCurrencyAmounts(orderCurrencyRows),
      orderAmountMissing,
      units: platforms.reduce((sum, key) => sum + Number(row[`${key}_units`] || 0), 0),
      revenue: !salesRows || amounts.some(value => value == null) ? null : amounts.reduce((sum, value) => sum + Number(value), 0),
      saleRub: !rubAmounts.length || rubAmounts.some(value => value == null) ? null : rubAmounts.reduce((sum, value) => sum + value, 0),
      salesRows,
    };
  });
}

export function summarizeDays(rows) {
  const sales = rows.filter(row => row.salesRows > 0);
  return {
    orderedUnits: rows.reduce((sum, row) => sum + row.orderedUnits, 0),
    orders: rows.reduce((sum, row) => sum + row.orders, 0),
    wbOrders: rows.length && rows.some(row => row.wbOrders != null) ? rows.reduce((sum, row) => sum + (row.wbOrders || 0), 0) : null,
    ozonOrders: rows.length && rows.some(row => row.ozonOrders != null) ? rows.reduce((sum, row) => sum + (row.ozonOrders || 0), 0) : null,
    ...Object.fromEntries(['warehouseOrders', 'sellerOrders', 'otherOrders'].map(field => [field, rows.reduce((sum, row) => sum + Number(row[field] || 0), 0)])),
    orderCurrencies: mergeCurrencyAmounts(rows.flatMap(row => row.orderCurrencies || [])),
    orderAmountMissing: rows.some(row => row.orderAmountMissing),
    units: rows.reduce((sum, row) => sum + row.units, 0),
    salesRows: sales.reduce((sum, row) => sum + row.salesRows, 0),
    revenue: !sales.length || sales.some(row => row.revenue == null) ? null : sales.reduce((sum, row) => sum + row.revenue, 0),
    saleRub: !sales.length || sales.some(row => row.saleRub == null) ? null : sales.reduce((sum, row) => sum + row.saleRub, 0),
  };
}

export function csvCell(value) {
  let text = value == null ? '' : String(value);
  if (/^[\s]*[=+@-]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function dailyCsv(rows, platform) {
  return '\uFEFF' + [
    ['日期', '订单数（缓存）', 'WB 订单', 'Ozon 订单', '订单金额（原币，非成交额）', '成交件数', '成交销售额（RUB）', '销售记录行数', '下单件数', `${platform === 'wb' ? 'FBW' : platform === 'ozon' ? 'FBO' : 'FBW/FBO'} 订单`, 'FBS 订单', '未识别模式订单'],
    ...rows.map(row => [row.date, row.orders, row.wbOrders, row.ozonOrders, formatOrderAmounts(row.orderCurrencies, row.orderAmountMissing), row.units, row.saleRub == null ? null : row.saleRub.toFixed(2), row.salesRows, row.orderedUnits, row.warehouseOrders, row.sellerOrders, row.otherOrders]),
  ].map(row => platform ? row.filter((_, index) => index !== 2 && index !== 3) : row).map(row => row.map(csvCell).join(',')).join('\r\n');
}
