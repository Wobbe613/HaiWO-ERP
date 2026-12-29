import {formatOrderAmounts} from './dashboard.js';

const validCode = code => typeof code === 'string' && /^[A-Z]{3}$/.test(code);
const validAmount = value => (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) && Number.isFinite(Number(value));

function moneyText(items) {
  if (!items?.length) return '金额缺失';
  return items.map(item => {
    if (!validCode(item?.currency)) return '币种缺失';
    return validAmount(item.amount) ? formatOrderAmounts([item]) : item.currency + ' 金额缺失';
  }).join(' · ');
}

// One selector per source currency. Never aggregate order prices and sale proceeds together.
export function moneyOptions(trend, platforms, kind) {
  const codes = new Set();
  for (const row of trend) for (const platform of platforms) {
    for (const item of row[platform + '_' + kind + '_currencies'] || []) {
      if (validCode(item?.currency)) codes.add(item.currency);
    }
  }
  const title = kind === 'order' ? '下单金额' : '成交销售额';
  if (!codes.size) return [{value: kind + ':', label: title}];
  return [...codes].sort().map(code => ({value: kind + ':' + code, label: title + '（' + code + '）'}));
}

export function chartAmount(row, platform, metric) {
  const [kind, code] = metric.split(':');
  if (kind === 'order' && Number(row[platform + '_order_count']) === 0) return 0;
  if (!validCode(code)) return null;
  const amounts = (row[platform + '_' + kind + '_currencies'] || []).filter(item => item?.currency === code);
  if (!amounts.length || amounts.some(item => !validAmount(item.amount))) return null;
  return amounts.reduce((total, item) => total + Number(item.amount), 0);
}

export function tooltipMoney(row, platform, covered, jobs = []) {
  const orders = Number(row[platform + '_order_count'] || 0);
  const sales = Number(row[platform + '_sales_rows'] || 0);
  const job = jobs.find(j => j.name === (platform === 'wb' ? 'wb:sales' : 'ozon:postings'));
  const noSales = job?.lastError ? '成交同步异常，暂无记录'
    : job && !job.lastSuccessAt ? '等待成交同步' : '当日暂无成交记录';
  return {
    orders,
    order: orders ? moneyText(row[platform + '_order_currencies']) : '当日暂无订单',
    club: platform === 'wb' && covered && orders && row.wb_club_estimates?.length
      ? moneyText(row.wb_club_estimates) : null,
    sales: sales ? moneyText(row[platform + '_sales_currencies']) : noSales,
  };
}

