// Wildberries 卖家 API connector
// 注意：WB 新旧域名在不同时期有变化，本机网络下 statistics-api 可达；
// 若未来域名变化，改 server/.env 的 WB_BASE_URL 即可。
import { config } from '../config.js';
import { requestJson } from './http.js';
import { wbStockItems } from '../domain/wb-stocks.js';
import { parseWbFinanceJson } from '../domain/wb-finance.js';
import { collectWbOrderFeed } from '../domain/wb-order-feed.js';
import { collectWbCards } from '../domain/wb-catalog.js';

export async function fetchProductCards() {
  checkToken();
  return collectWbCards(body => requestJson(config.wb.contentUrl + '/content/v2/get/cards/list', {
    method:'POST',headers:{Authorization:config.wb.token,'Content-Type':'application/json'},body,platform:'wb',minRequestGapMs:1000,
  }));
}
export async function fetchProductPrices() {
  checkToken();const rows=[];
  for(let offset=0;offset<1000000;offset+=1000) {
    const data=await requestJson(config.wb.pricesUrl + '/api/v2/list/goods/filter?limit=1000&offset='+offset,{headers:{Authorization:config.wb.token},platform:'wb',minRequestGapMs:1000});
    if(data?.error || !Array.isArray(data?.data?.listGoods)) throw new Error('WB 商品价格响应不完整');
    if(!data.data.listGoods.length) return rows;
    rows.push(...data.data.listGoods);
  }
  throw new Error('WB 商品价格分页超过保护上限');
}

function checkToken() {
  if (!config.wb.token) {
    const e = new Error('未配置 WB_TOKEN（server/.env）');
    e.status = 0;
    throw e;
  }
}

async function get(path) {
  checkToken();
  return requestJson(config.wb.baseUrl + path, {
    headers: { Authorization: config.wb.token },
    platform: 'wb',
    minRequestGapMs: 60000,
  });
}

async function postAnalytics(path, body) {
  checkToken();
  return requestJson(config.wb.analyticsUrl + path, {
    method: 'POST',
    headers: { Authorization: config.wb.token, 'Content-Type': 'application/json' },
    body,
    platform: 'wb',
    minRequestGapMs: 20000,
    withResponse: true,
  });
}

const isoDate = (d) => d.toISOString().slice(0, 10);

/** 销售（含退货）。WB 数据源每 ~30 分钟刷新，保留 90 天。 */
export async function fetchSales(daysBack = 7) {
  return fetchStatistics('sales', daysBack);
}

/** 订单（含未销售） */
export async function fetchOrders(daysBack = 3) {
  return fetchStatistics('orders', daysBack);
}

/** Complete order flow, including orders not yet present in the statistics endpoint. */
export async function fetchOrderFeed() {
  checkToken();
  return collectWbOrderFeed(body => requestJson(config.wb.analyticsUrl + '/api/analytics/v1/order-feed', {
    method: 'POST', headers: { Authorization: config.wb.token, 'Content-Type': 'application/json' },
    body, platform: 'wb', minRequestGapMs: 61000,
  }));
}

async function fetchStatistics(kind, daysBack) {
  let from = isoDate(new Date(Date.now() + 3 * 3600e3 - daysBack * 86400e3));
  const items = new Map();
  for (let page = 0; page < 200; page++) {
    const rows = await get(`/api/v1/supplier/${kind}?dateFrom=${encodeURIComponent(from)}&flag=0`);
    if (!Array.isArray(rows)) throw new Error(`WB ${kind} 响应缺少明细数组`);
    for (const row of rows) {
      const id = kind === 'sales' ? row.saleID : row.srid ?? row.odid;
      if (id == null) throw new Error(`WB ${kind} 明细缺少标识，已停止写入`);
      items.set(String(id), row);
    }
    if (rows.length < 80000) return [...items.values()];
    const next = rows.at(-1)?.lastChangeDate;
    if (!next || next <= from) throw new Error(`WB ${kind} 分页游标未推进，未写入不完整数据`);
    from = next;
  }
  throw new Error(`WB ${kind} 分页超过保护上限，未写入不完整数据`);
}

/**
 * 仓库库存快照。
 * 旧 GET /api/v1/supplier/stocks 已废弃（release-notes id=494），
 * 只读取 WB 平台仓，卖家仓由本地台账管理。
 */
export async function fetchStocks() {
  const items = [];
  const limit = 250000;
  for (let page = 0; page < 200; page++) {
    const response = await postAnalytics('/api/analytics/v1/stocks-report/wb-warehouses',
      { limit, offset: items.length });
    const rows = response.status === 204 ? [] : wbStockItems(response.data);
    for (const row of rows) items.push({...row, _erpWarehouseType: 'wb_warehouse'});
    if (rows.length < limit) return items;
  }
  throw new Error('FBW 库存分页超过保护上限，保留上次快照');
}

/** Published daily realization report details; never an account balance. */
export async function fetchFinanceDetails(daysBack = 30) {
  checkToken();
  const dateFrom = isoDate(new Date(Date.now() + 3 * 3600e3 - daysBack * 86400e3));
  const dateTo = isoDate(new Date(Date.now() + 3 * 3600e3));
  const rows = [];
  let rrdId = '0';
  for (let page = 0; page < 200; page++) {
    const response = await requestJson(config.wb.financeUrl + '/api/finance/v1/sales-reports/detailed', {
      method: 'POST', headers: { Authorization: config.wb.token, 'Content-Type': 'application/json' },
      body: { dateFrom, dateTo, period: 'daily', limit: 100000, rrdId: JSON.rawJSON(rrdId) },
      platform: 'wb', minRequestGapMs: 61000, jsonParser: parseWbFinanceJson, withResponse: true,
    });
    // The contract requires pagination until HTTP 204, including after a short page.
    if (response.status === 204) return { rows, dateFrom, dateTo, period: 'daily' };
    const data = response.data;
    if (!Array.isArray(data)) throw new Error('WB 财务响应结构异常：缺少报表明细数组');
    if (!data.length) throw new Error('WB 财务返回空数组但未确认结束，未写入不完整报表');
    for (const row of data) rows.push(row);
    const next = String(data.at(-1)?.rrdId ?? '');
    if (!/^\d+$/.test(next) || BigInt(next) <= BigInt(rrdId)) throw new Error('WB 财务明细分页游标未推进');
    rrdId = next;
  }
  throw new Error('WB 财务分页超过保护上限，未写入不完整报表');
}
