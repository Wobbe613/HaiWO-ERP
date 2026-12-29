import {workerData} from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 轻量 .env 解析（避免额外依赖）
function loadEnvFile() {
  const envPath = process.env.HAIWO_ENV_FILE || path.join(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return {};
  const out = {};
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    if (line.trim().startsWith('#')) continue;
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '').trim();
  }
  return out;
}

const env = { ...loadEnvFile() };
// 进程环境变量优先于 .env 文件
for (const k of ['PORT', 'WB_TOKEN', 'WB_BASE_URL', 'WB_ANALYTICS_URL', 'WB_FINANCE_URL', 'WB_CONTENT_URL', 'WB_PRICES_URL', 'WB_CALENDAR_URL', 'OZON_CLIENT_ID', 'OZON_API_KEY', 'OZON_BASE_URL',
  'SYNC_ORDERS_MIN', 'SYNC_STOCKS_MIN', 'SYNC_FINANCE_MIN', 'SYNC_RATES_MIN', 'REPORTING_CURRENCY',
  'BOC_RATES_URL', 'BOC_STALE_MIN']) {
  if (process.env[k] !== undefined) env[k] = process.env[k];
}

const num = (v, dflt) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : dflt);

export const config = {
  port: num(env.PORT, 3100),
  dataDir: workerData?.dir || process.env.ERP_DATA_DIR || path.join(__dirname, '..', 'data'),
  wb: {
    token: env.WB_TOKEN || '',
    calendarUrl: (env.WB_CALENDAR_URL || 'https://dp-calendar-api.wildberries.ru').replace(/\/+$/, ''),
    contentUrl: (env.WB_CONTENT_URL || 'https://content-api.wildberries.ru').replace(/\/+$/, ''),
    pricesUrl: (env.WB_PRICES_URL || 'https://discounts-prices-api.wildberries.ru').replace(/\/+$/, ''),
    baseUrl: (env.WB_BASE_URL || 'https://statistics-api.wildberries.ru').replace(/\/+$/, ''),
    // 分析模块（库存报表等）独立域名
    analyticsUrl: (env.WB_ANALYTICS_URL || 'https://seller-analytics-api.wildberries.ru').replace(/\/+$/, ''),
    financeUrl: (env.WB_FINANCE_URL || 'https://finance-api.wildberries.ru').replace(/\/+$/, ''),
  },
  ozon: {
    clientId: env.OZON_CLIENT_ID || '',
    apiKey: env.OZON_API_KEY || '',
    baseUrl: (env.OZON_BASE_URL || 'https://api-seller.ozon.ru').replace(/\/+$/, ''),
  },
  intervals: {
    ordersMin: num(env.SYNC_ORDERS_MIN, 5),
    orderPollSeconds: Math.max(65,num(process.env.ERP_ORDER_POLL_SECONDS || env.ERP_ORDER_POLL_SECONDS,65)),
    stocksMin: Math.max(30,num(process.env.ERP_FBW_POLL_SECONDS || env.ERP_FBW_POLL_SECONDS, 60))/60,
    financeMin: num(env.SYNC_FINANCE_MIN, 60),
    ratesMin: num(env.SYNC_RATES_MIN, 30),
  },
  reportingCurrency: (env.REPORTING_CURRENCY || 'CNY').toUpperCase(),
  boc: {
    ratesUrl: env.BOC_RATES_URL || 'https://www.bankofchina.com/sourcedb/whpj/',
    staleMinutes: num(env.BOC_STALE_MIN, 180),
  },
};

if (workerData?.dir) {
  const {credentials,platform} = workerData;
  config.wb.token = platform === 'wb' ? credentials.token : '';
  config.ozon.clientId = platform === 'ozon' ? credentials.clientId : '';
  config.ozon.apiKey = platform === 'ozon' ? credentials.apiKey : '';
}
export function credsStatus() {
  return {
    wb: {
      hasToken: Boolean(config.wb.token),
      note: config.wb.token ? '' : '缺少 WB_TOKEN，请在 server/.env 填入卖家后台生成的 API 令牌',
    },
    ozon: {
      hasClientId: /^\d+$/.test(config.ozon.clientId),
      hasApiKey: Boolean(config.ozon.apiKey),
      note: /^\d+$/.test(config.ozon.clientId)
        ? ''
        : 'Ozon Client-Id 必须是纯数字（卖家后台 Настройки → API-ключи 中密钥旁的 Id клиента），当前未配置或格式不对',
    },
  };
}
