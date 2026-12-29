import { wbCosts, wbProfitReport } from '../domain/wb-gross-profit.js';
import { moscowDay, moscowDateSql } from '../domain/moscow.js';
import { Router } from 'express';
import { db, kvGet, kvSet, upsertProduct, writeAudit } from '../db.js';
import { config, credsStatus } from '../config.js';
import { jobStatus, runJob } from '../sync/scheduler.js';
import * as ozon from '../connectors/ozon.js';
import { rateStatus, latestRate } from '../connectors/boc-rates.js';
import { canonicalProductKey } from '../domain/normalization.js';
import { createOrderProductResolver } from '../domain/order-products.js';
import { dashboardRange, completeTotal, clubEstimateSql, orderedUnitsSql, dashboardOrderCountsSql, WB_DASHBOARD_CLUB_DISCOUNT } from '../domain/dashboard.js';
import { orderStatusFilter } from '../domain/order-status.js';
import { listMonthlyFinance, getMonthlyFinance } from '../domain/monthly-finance.js';
import { financeViewRow, summarizeFinance } from '../domain/wb-finance.js';
import { saleRevenueSql } from '../domain/sales-sql.js';
import { platformOverview } from '../domain/stock-overview.js';
import { replenishmentOverview } from '../domain/replenishment.js';

import { wbPromotions } from './wb-promotions.js';
import { wbProducts } from './wb-products.js';
import { wbFunnel } from './wb-funnel.js';
import { ozonWorkspace } from './ozon-workspace.js';
import { createPurchaseLedgerRouter } from './purchase-ledger.js';
import { scopePlatformData } from '../domain/platform-scope.js';
export const api = Router();
api.use((req,res,next) => {
  const platform = req.query.platform;
  if (!platform) return next();
  if (!['wb','ozon'].includes(platform)) return res.status(400).json({error:'请选择 WB 或 Ozon 工作区'});
  const explicit = req.path.match(/^\/(?:orders|products|prices)\/(wb|ozon)(?:\/|$)/)?.[1];
  const jobPlatform = decodeURIComponent(req.path).match(/^\/sync\/run\/(wb|ozon):/)?.[1];
  if ((explicit && explicit!==platform) || (jobPlatform && jobPlatform!==platform) || (req.path==='/ozon/ship' && platform!=='ozon')) return res.status(403).json({error:'当前工作区不能操作另一个平台的数据'});
  const json = res.json.bind(res);
  res.json = data => json(scopePlatformData(data,platform,req.path));
  next();
});
const stockThreshold = req => Number(kvGet(req.query.platform ? 'stock_threshold_'+req.query.platform : 'stock_threshold') ?? kvGet('stock_threshold') ?? 10);

api.use('/wb/products',wbProducts);
api.use('/wb/promotions',wbPromotions);
api.use('/wb/funnel',wbFunnel);
api.use('/ozon',ozonWorkspace);
api.use('/purchase-ledger',createPurchaseLedgerRouter({db,writeAudit}));

const orderDay = moscowDateSql('created_at');
const saleDay = moscowDateSql('date');

api.get('/health', (_req, res) => res.json({ ok: true, at: new Date().toISOString() }));

api.get('/finance', (req, res) => {
  let range;
  try { range = dashboardRange(req.query); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(req.query.pageSize) || 20)));
  if (req.query.platform === 'ozon') {
    const where = "platform='ozon' AND substr(date,1,10) BETWEEN ? AND ?";
    const total = db.prepare('SELECT COUNT(*) n FROM finance WHERE '+where).get(range.start,range.end).n;
    const rows = db.prepare('SELECT platform,txn_id,date,type,amount,comment,raw_json FROM finance WHERE '+where+' ORDER BY date DESC,id DESC LIMIT ? OFFSET ?').all(range.start,range.end,pageSize,(page-1)*pageSize).map(row=>{
      const raw = safeJson(row.raw_json);
      return {...row,raw_json:undefined,currency:raw?.total_amount?.currency || 'RUB'};
    });
    return res.json({range,total,page,pageSize,rows,source:'Ozon начисления / accruals',note:'Ozon 已采集计提流水，不代表余额或可提现金额'});
  }
  if(req.query.fulfillment && !['fbs','fbw','unknown'].includes(req.query.fulfillment))return res.status(400).json({error:'请选择有效的财务履约类型'});
  const costs = wbCosts(db);
  let records = db.prepare(`WITH wb_ids AS MATERIALIZED (
      SELECT order_id FROM erp_orders WHERE platform='wb'
    )
    SELECT txn_id,date,amount,raw_json,
      json_extract(raw_json,'$.srid') IN (SELECT order_id FROM wb_ids) linked_order
    FROM finance WHERE platform='wb' AND type='wb_settlement_detail' AND substr(date,1,10) BETWEEN ? AND ?
    ORDER BY date DESC, id DESC`).all(range.start, range.end).map(financeViewRow);
  if(req.query.fulfillment)records=records.filter(row=>row.fulfillment===req.query.fulfillment);
  if(req.query.q){const query=String(req.query.q).trim().toLowerCase();records=records.filter(row=>[row.sku,row.nm_id,row.product_name,row.order_id].some(value=>String(value || '').toLowerCase().includes(query)));}
  const profit = wbProfitReport(records, costs);
  const coverage = safeJson(kvGet('wb_finance_window'));
  res.json({ range, total: records.length, page, pageSize,
    rows: records.slice((page - 1) * pageSize, page * pageSize),
    profit, costs, summary: summarizeFinance(records), coverage: coverage && !Array.isArray(coverage) ? coverage : null,
    note: 'WB 已发布的日结算明细；商品应结额已扣佣金，费用独立列示，不代表账户余额或提现金额',
  });
});

function convertToReporting(amount, currency) {
  if (amount == null) return null;
  const c = String(currency || '').toUpperCase();
  if (c === config.reportingCurrency) return Number(amount);
  const rate = latestRate(c, config.reportingCurrency);
  if (!rate || rate.conversion_rate == null) return null;
  return Number(amount) * Number(rate.conversion_rate) / Number(rate.unit || 1);
}

function currencySummary(rows) {
  return rows.map(row => ({
    ...row,
    reporting_currency: config.reportingCurrency,
    reporting_amount: convertToReporting(row.revenue, row.currency),
  }));
}

api.get('/rates', (_req, res) => {
  res.json(rateStatus());
});

api.get('/rates/status', (_req, res) => {
  const status = rateStatus();
  res.json({ ...status, reference_only: true, note: '中国银行页面是参考牌价，不是实际成交价或平台结算价' });
});

api.get('/reconciliation', (_req, res) => {
  const sales = db.prepare(`SELECT platform, currency, COUNT(*) rows_count,
      COUNT(DISTINCT CASE WHEN order_id IS NOT NULL AND TRIM(order_id) <> '' THEN order_id END) sales_linked_order_count,
      SUM(CASE WHEN order_id IS NULL OR TRIM(order_id) = '' THEN 1 ELSE 0 END) sales_missing_order_id,
      COALESCE(SUM(CASE WHEN is_cancel=1 THEN 1 ELSE 0 END),0) cancelled_rows,
      COALESCE(SUM(CASE WHEN is_return=1 THEN qty ELSE 0 END),0) return_units,
      COALESCE(SUM(CASE WHEN is_cancel=0 AND is_return=0 THEN qty ELSE 0 END),0) sale_units,
      ${saleRevenueSql()} revenue,
      COUNT(CASE WHEN source_currency IS NULL OR source_amount IS NULL THEN 1 END) missing_money,
      MIN(date) coverage_from, MAX(date) coverage_to
    FROM sales GROUP BY platform, currency`).all();
  const orders = db.prepare(`SELECT platform, COUNT(*) order_rows, COUNT(DISTINCT order_id) order_count,
      SUM(CASE WHEN status LIKE '%cancel%' OR status LIKE '%return%' OR canceled_at IS NOT NULL THEN 1 ELSE 0 END) cancelled_orders,
      SUM(CASE WHEN status NOT LIKE '%cancel%' AND status NOT LIKE '%return%' AND canceled_at IS NULL THEN 1 ELSE 0 END) active_orders,
      MIN(created_at) coverage_from, MAX(created_at) coverage_to
    FROM erp_orders GROUP BY platform`).all();
  const stocks = db.prepare(`SELECT platform, COUNT(*) snapshot_rows,
      COUNT(DISTINCT stock_key) distinct_stock_keys,
      SUM(CASE WHEN warehouse_type='product_level' OR warehouse IS NULL THEN 1 ELSE 0 END) missing_warehouse,
      COALESCE(SUM(qty_available),0) available_units, MAX(updated_at) last_updated
    FROM platform_stocks GROUP BY platform`).all();
  const jobs = db.prepare(`SELECT platform, job, MAX(finished_at) last_success
    FROM sync_runs WHERE ok=1 GROUP BY platform, job`).all();
  const batches = db.prepare(`SELECT b.* FROM sync_batches b
    INNER JOIN (SELECT platform, job, MAX(id) id FROM sync_batches GROUP BY platform, job) latest
      ON latest.id=b.id ORDER BY b.platform, b.job`).all();
  res.json({ at: new Date().toISOString(), reporting_currency: config.reportingCurrency,
    rates: rateStatus(), sales: currencySummary(sales), orders, stocks, jobs, batches,
    definitions: {
      order_count: '订单表中的平台订单数，包含取消订单；不是销售行数',
      sales_linked_order_count: '销售表中有明确 order_id 的去重订单数',
      sale_units: '排除取消和退货后的成交件数',
      revenue: '排除取消和退货后的原币销售行金额',
    } });
});

api.get('/dashboard', (req, res) => {
  let range;
  try { range = dashboardRange(req.query); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  const today = moscowDay(new Date().toISOString());
  const creds = credsStatus();
  const todayRows = db.prepare(`SELECT platform, COALESCE(currency, source_currency, 'RUB') currency,
      COUNT(DISTINCT CASE WHEN is_cancel=0 AND is_return=0 AND order_id IS NOT NULL AND TRIM(order_id) <> '' THEN order_id END) linked_order_count,
      COALESCE(SUM(CASE WHEN is_cancel=0 AND is_return=0 THEN qty ELSE 0 END),0) units,
      ${saleRevenueSql()} revenue
    FROM sales WHERE ${saleDay}=? GROUP BY platform, COALESCE(currency, source_currency, 'RUB')`).all(today);
  const todayOrderRows = db.prepare(`SELECT platform,
      COUNT(DISTINCT order_id) order_count, ${orderedUnitsSql} order_units,
      SUM(CASE WHEN status LIKE '%cancel%' OR status LIKE '%return%' OR canceled_at IS NOT NULL THEN 1 ELSE 0 END) cancelled_order_count
    FROM erp_orders WHERE ${orderDay}=? GROUP BY platform`).all(today);
  const blankToday = () => ({ order_count: 0, order_units: 0, cancelled_order_count: 0, linked_order_count: 0, units: 0, revenue: 0, currency: null, currencies: [], reporting_amount: null });
  const todayByPlatform = { wb: blankToday(), ozon: blankToday() };
  for (const row of todayOrderRows) {
    const current = todayByPlatform[row.platform] || blankToday();
    current.order_units = row.order_units;
    current.order_count = Number(row.order_count || 0);
    current.cancelled_order_count = Number(row.cancelled_order_count || 0);
    todayByPlatform[row.platform] = current;
  }
  for (const row of todayRows) {
    const current = todayByPlatform[row.platform] || blankToday();
    const item = { currency: row.currency, linked_order_count: Number(row.linked_order_count || 0), units: Number(row.units || 0), revenue: row.revenue == null ? null : Number(row.revenue), reporting_amount: convertToReporting(row.revenue, row.currency) };
    current.linked_order_count += item.linked_order_count;
    current.units += item.units;
    current.currencies.push(item);
    current.reporting_amount = completeTotal(current.currencies.map(x => x.reporting_amount));
    if (current.currencies.length === 1) {
      current.currency = item.currency;
      current.revenue = item.revenue;
    } else {
      current.currency = null;
      current.revenue = null;
    }
    todayByPlatform[row.platform] = current;
  }

  const trend = {};
  for (let i = 0; i < range.days; i++) {
    const d = new Date(Date.parse(range.start) + i * 86400e3).toISOString().slice(0, 10);
    trend[d] = { date: d, wb_order_count: 0, wb_order_units: 0, wb_order_currencies: [], wb_units: 0, wb_revenue: 0, wb_sales_rows: 0, ozon_order_count: 0, ozon_order_units: 0, ozon_order_currencies: [], ozon_units: 0, ozon_revenue: 0, ozon_sales_rows: 0 };
    for (const platform of ['wb', 'ozon']) for (const model of ['fbo', 'fbs', 'other']) trend[d][`${platform}_order_${model}_count`] = 0;
  }
  const trendRows = db.prepare(`SELECT ${saleDay} date, platform,
      COALESCE(SUM(CASE WHEN is_cancel=0 AND is_return=0 THEN qty ELSE 0 END),0) units,
      ${saleRevenueSql()} revenue,
      COALESCE(source_currency, currency, 'RUB') currency, COUNT(*) sales_rows
    FROM sales WHERE ${saleDay} BETWEEN ? AND ? GROUP BY ${saleDay}, platform, COALESCE(source_currency, currency, 'RUB')`).all(range.start, range.end);
  const trendOrderRows = db.prepare(`SELECT ${orderDay} date, platform,
      ${dashboardOrderCountsSql()}, ${orderedUnitsSql} order_units
    FROM erp_orders WHERE ${orderDay} BETWEEN ? AND ? GROUP BY ${orderDay}, platform`).all(range.start, range.end);
  const orderCurrencyRows = db.prepare(`SELECT ${orderDay} date, platform,
      COALESCE(source_currency, currency) currency,
      CASE WHEN COUNT(*)=COUNT(source_amount) THEN ROUND(SUM(${clubEstimateSql()}),2) ELSE NULL END club_estimate,
      CASE WHEN COUNT(*)=COUNT(source_amount) THEN ROUND(SUM(source_amount),2) ELSE NULL END gross_amount
    FROM erp_orders WHERE ${orderDay} BETWEEN ? AND ?
    GROUP BY ${orderDay}, platform, COALESCE(source_currency, currency)`).all(range.start, range.end);
  for (const row of trendRows) {
    if (!trend[row.date]) continue;
    const prefix = row.platform === 'wb' ? 'wb' : 'ozon';
    (trend[row.date][`${prefix}_sales_currencies`] ||= []).push({currency:row.currency,amount:row.revenue});
    trend[row.date][`${prefix}_units`] += Number(row.units || 0);
    trend[row.date][`${prefix}_sales_rows`] += Number(row.sales_rows || 0);
    const converted = convertToReporting(row.revenue, row.currency);
    const previous = trend[row.date][`${prefix}_revenue`];
    trend[row.date][`${prefix}_revenue`] = converted == null || previous == null ? null : previous + converted;
  }
  for (const row of trendOrderRows) {
    if (!trend[row.date] || !['wb', 'ozon'].includes(row.platform)) continue;
    for (const field of ['order_units', 'order_count', 'order_fbo_count', 'order_fbs_count', 'order_other_count']) trend[row.date][`${row.platform}_${field}`] = Number(row[field] || 0);
  }
  for (const row of orderCurrencyRows) {
    if (trend[row.date] && ['wb', 'ozon'].includes(row.platform)) {
      trend[row.date][`${row.platform}_order_currencies`].push({ currency: row.currency, amount: row.gross_amount });
      (trend[row.date][`${row.platform}_order_gross_currencies`] ||= []).push({ currency: row.currency, amount: row.gross_amount });
      if (row.platform === 'wb') (trend[row.date].wb_club_estimates ||= []).push({ currency: row.currency, amount: row.club_estimate });
    }
  }

  const recentOrderQuery = db.prepare(`SELECT platform, order_id, posting_number, status, fulfillment,
    warehouse, created_at, price, currency, source_amount, source_currency, reporting_amount,
    reporting_currency, products_json FROM erp_orders WHERE platform=? ORDER BY COALESCE(created_at, updated_at) DESC LIMIT 6`);
  const recentOrders = ['wb', 'ozon'].flatMap(platform => recentOrderQuery.all(platform))
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .map(r => ({ ...r, products: safeJson(r.products_json), products_json: undefined }));
  const threshold = stockThreshold(req);
  const lowStock = db.prepare(`SELECT platform, COALESCE(nm_id, sku, offer_id) pid, MAX(name) name, MAX(brand) brand,
    SUM(qty_available) total_qty, COUNT(DISTINCT stock_key) warehouses_cnt
    FROM platform_stocks GROUP BY platform, COALESCE(nm_id, sku, offer_id) HAVING SUM(qty_available) <= ?
    ORDER BY total_qty ASC LIMIT 50`).all(threshold);
  const lowStockCounts = db.prepare(`SELECT platform, COUNT(*) count FROM (
    SELECT platform FROM platform_stocks GROUP BY platform, COALESCE(nm_id, sku, offer_id)
    HAVING SUM(qty_available) <= ?
  ) GROUP BY platform`).all(threshold);
  const financeSummary = db.prepare(`SELECT platform, type, COUNT(*) cnt, COALESCE(SUM(amount),0) total,
    'RUB' currency FROM finance GROUP BY platform, type`).all();
  const stockSummary = db.prepare(`SELECT platform, COUNT(DISTINCT stock_key) skus,
    COALESCE(SUM(qty_available),0) total_qty,
    SUM(CASE WHEN warehouse_type='wb_warehouse' THEN qty_available ELSE 0 END) wb_warehouse_qty,
    MAX(updated_at) stock_time
    FROM platform_stocks GROUP BY platform`).all();
  const rate = latestRate('RUB', config.reportingCurrency);
  const lastSync = db.prepare(`SELECT platform, MAX(finished_at) last_success FROM sync_runs WHERE ok=1 GROUP BY platform`).all();
  const latestBatches = db.prepare(`SELECT b.* FROM sync_batches b
    INNER JOIN (SELECT platform, job, MAX(id) id FROM sync_batches GROUP BY platform, job) latest
      ON latest.id=b.id ORDER BY b.platform, b.job`).all();
  res.json({ at: new Date().toISOString(), range, creds, jobs: jobStatus(),
    reporting_currency: config.reportingCurrency, rate_status: rateStatus(), rate,
    wb_order_coverage: safeJson(kvGet('wb_live_orders_window')) || null,
    wb_club_discount: WB_DASHBOARD_CLUB_DISCOUNT,
    last_sync: lastSync,
    latest_batches: latestBatches,
    today: {
      wb: todayByPlatform.wb, ozon: todayByPlatform.ozon,
      total_order_count: todayByPlatform.wb.order_count + todayByPlatform.ozon.order_count,
      total_units: todayByPlatform.wb.units + todayByPlatform.ozon.units,
      total_reporting_revenue: completeTotal([...todayByPlatform.wb.currencies, ...todayByPlatform.ozon.currencies]
        .map(x => x.reporting_amount)),
      currencies: todayRows.map(x => ({ platform: x.platform, currency: x.currency, revenue: x.revenue, reporting_amount: convertToReporting(x.revenue, x.currency) })),
    },
    trend: Object.values(trend), recentOrders, lowStock, lowStockCounts, threshold, financeSummary, stockSummary,
  });
});

api.get('/orders', (req, res) => {
  const { platform, fulfillment, status, q } = req.query;
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Number(req.query.pageSize) || 20);
  const where = []; const params = [];
  if (platform) { where.push('platform = ?'); params.push(platform); }
  if (fulfillment) { where.push('fulfillment = ?'); params.push(fulfillment); }
  if (status) { const filter = orderStatusFilter(status); where.push(filter.sql); params.push(...filter.params); }
  if (q) {
    where.push(`(order_id LIKE ? OR posting_number LIKE ? OR products_json LIKE ? OR
      (platform='wb' AND EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(erp_orders.products_json) THEN erp_orders.products_json ELSE '[]' END) item
        JOIN wb_catalog c ON c.nm_id=CAST(COALESCE(json_extract(item.value,'$.nmId'),json_extract(item.value,'$.nmID'),json_extract(item.value,'$.nm_id')) AS TEXT)
        LEFT JOIN wb_product_notes n ON n.nm_id=c.nm_id
        WHERE json_extract(c.card_json,'$.vendorCode') LIKE ? OR json_extract(c.card_json,'$.title') LIKE ? OR n.alias LIKE ?)))`);
    params.push(...Array(6).fill(`%${q}%`));
  }
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM erp_orders ${whereSql}`).get(...params).c;
  const resolveProducts=createOrderProductResolver(db,req.query.platform);
  const rows = db.prepare(`SELECT platform, order_id, posting_number, status, fulfillment, warehouse,
    created_at, shipped_at, delivered_at, canceled_at, price, currency, source_amount, source_currency,
    reporting_amount, reporting_currency, products_json
    FROM erp_orders ${whereSql} ORDER BY COALESCE(created_at, '1970') DESC LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (page - 1) * pageSize)
    .map(r => ({ ...r, products: resolveProducts(safeJson(r.products_json),r.platform), products_json: undefined }));
  res.json({ total, page, pageSize, rows });
});

api.get('/orders/:platform/:orderId', (req, res) => {
  const row = db.prepare('SELECT * FROM erp_orders WHERE platform = ? AND order_id = ?')
    .get(req.params.platform, req.params.orderId);
  if (!row) return res.status(404).json({ error: '订单不存在' });
  row.products = createOrderProductResolver(db,row.platform)(safeJson(row.products_json),row.platform);
  row.raw = safeJson(row.raw_json);
  delete row.products_json; delete row.raw_json;
  res.json(row);
});

api.get('/orders/:platform/:orderId/timeline', (req, res) => {
  const row = db.prepare(`SELECT created_at, shipped_at, delivered_at, canceled_at, status, updated_at
    FROM erp_orders WHERE platform = ? AND order_id = ?`).get(req.params.platform, req.params.orderId);
  if (!row) return res.status(404).json({ error: '订单不存在' });
  const events = [
    ['created_at', '已创建'], ['shipped_at', '已发货'], ['delivered_at', '已送达'], ['canceled_at', '已取消'],
  ].filter(([key]) => row[key]).map(([key, label]) => ({ type: key.replace('_at', ''), label, at: row[key] }));
  res.json({ status: row.status, updated_at: row.updated_at, events });
});

api.get('/orders/kanban', (_req, res) => {
  const rows = db.prepare(`SELECT platform, status, fulfillment, COALESCE(currency, source_currency, 'RUB') currency,
      CASE WHEN status LIKE '%cancel%' OR status LIKE '%return%' THEN 'cancelled_or_returned' ELSE 'active_or_other' END order_bucket,
      COUNT(*) count, COALESCE(SUM(COALESCE(source_amount, price)),0) amount
    FROM erp_orders GROUP BY platform, status, fulfillment, COALESCE(currency, source_currency, 'RUB'),
      CASE WHEN status LIKE '%cancel%' OR status LIKE '%return%' THEN 'cancelled_or_returned' ELSE 'active_or_other' END
    ORDER BY count DESC`).all();
  res.json({ columns: rows });
});

api.get('/stocks', (req, res) => {
  const threshold = stockThreshold(req);
  const rows = platformOverview(db,req.query,threshold);
  const sync = jobStatus().find(job => job.name === req.query.platform + ':stocks') || null;
  const last = db.prepare("SELECT MAX(finished_at) at FROM sync_runs WHERE job=? AND ok=1").get(req.query.platform+':stocks');
  res.json({ threshold, rows, sync, lastSuccessAt:sync?.lastSuccessAt || last.at });
});

function ensureObservedProducts() {
  const rows = db.prepare(`
    SELECT platform, COALESCE(nm_id, sku, offer_id) external_id,
      MAX(offer_id) offer_id, MAX(name) title, MAX(brand) brand, MAX(subject) category,
      MAX(updated_at) updated_at
    FROM platform_stocks
    WHERE COALESCE(nm_id, sku, offer_id) IS NOT NULL
    GROUP BY platform, COALESCE(nm_id, sku, offer_id)
    UNION ALL
    SELECT platform, COALESCE(nm_id, sku, offer_id) external_id,
      MAX(offer_id) offer_id, MAX(name) title, MAX(brand) brand, MAX(subject) category,
      MAX(updated_at) updated_at
    FROM sales
    WHERE COALESCE(nm_id, sku, offer_id) IS NOT NULL
    GROUP BY platform, COALESCE(nm_id, sku, offer_id)
  `).all();
  for (const row of rows) {
    upsertProduct({
      platform: row.platform,
      external_id: String(row.external_id),
      offer_id: row.offer_id || null,
      title: row.title || null,
      brand: row.brand || null,
      category: row.category || null,
      image_url: null,
      raw_json: null,
      min_price: null,
    });
  }
}

api.get('/capabilities', (_req, res) => {
  const creds = credsStatus();
  res.json({
    at: new Date().toISOString(),
    platforms: {
      wb: {
        configured: creds.wb.hasToken,
        observed: ['销售与退货', '订单', 'FBW 平台仓库存', '财务日结算明细'],
        limited: ['财务为已发布结算报表，与当天订单和账户余额口径不同；取决于令牌 Finance 权限'],
        writable: [],
      },
      ozon: {
        configured: creds.ozon.hasClientId && creds.ozon.hasApiKey,
        observed: ['fbs postings (v4)', 'fbo postings (v3)', 'finance accruals (by-day)'],
        limited: ['旧财务流水接口 /v3/finance/transaction/* 已被 Ozon 于 2026-07-06 平台侧停用，已迁移到 /v1/finance/accrual/by-day'],
        writable: ['fbs ship'],
      },
    },
  });
});

api.get('/products', (req, res) => {
  ensureObservedProducts();
  const { platform, q, status } = req.query;
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 30));
  const where = []; const params = [];
  if (platform) { where.push('p.platform = ?'); params.push(platform); }
  if (status) { where.push('p.status = ?'); params.push(status); }
  if (q) { where.push('(p.external_id LIKE ? OR p.offer_id LIKE ? OR p.title LIKE ? OR p.brand LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`); }
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) count FROM products p ${whereSql}`).get(...params).count;
  const rows = db.prepare(`SELECT p.*, COALESCE(sa.stock_qty, 0) stock_qty,
      COALESCE(sa.warehouse_count, 0) warehouse_count, COALESCE(va.sold_qty, 0) sold_qty
    FROM products p
    LEFT JOIN (
      SELECT platform, COALESCE(nm_id, sku, offer_id) external_id,
        SUM(qty_available) stock_qty, COUNT(DISTINCT stock_key) warehouse_count
      FROM platform_stocks GROUP BY platform, COALESCE(nm_id, sku, offer_id)
    ) sa ON sa.platform=p.platform AND sa.external_id=p.external_id
    LEFT JOIN (
      SELECT platform, COALESCE(nm_id, sku, offer_id) external_id,
        SUM(CASE WHEN is_return=0 AND is_cancel=0 THEN qty ELSE 0 END) sold_qty
      FROM sales GROUP BY platform, COALESCE(nm_id, sku, offer_id)
    ) va ON va.platform=p.platform AND va.external_id=p.external_id
    ${whereSql} ORDER BY p.updated_at DESC LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (page - 1) * pageSize);
  res.json({ total, page, pageSize, rows });
});

api.get('/products/:platform/:externalId', (req, res) => {
  ensureObservedProducts();
  const product = db.prepare('SELECT * FROM products WHERE platform=? AND external_id=?')
    .get(req.params.platform, req.params.externalId);
  if (!product) return res.status(404).json({ error: '商品不存在' });
  const variants = db.prepare(`SELECT * FROM product_variants WHERE platform=? AND (sku=? OR sku IN
    (SELECT sku FROM platform_stocks WHERE platform=? AND COALESCE(nm_id, sku, offer_id)=?))`).all(
    req.params.platform, product.offer_id || req.params.externalId, req.params.platform, req.params.externalId);
  const stocks = db.prepare(`SELECT warehouse, qty_full, qty_available, updated_at FROM platform_stocks
    WHERE platform=? AND COALESCE(nm_id, sku, offer_id)=? ORDER BY warehouse`).all(req.params.platform, req.params.externalId);
  res.json({ product, variants, stocks });
});

api.get('/prices', (req, res) => {
  const { platform, q } = req.query;
  const where = []; const params = [];
  if (platform) { where.push('p.platform=?'); params.push(platform); }
  if (q) { where.push('(p.sku LIKE ? OR p.offer_id LIKE ? OR p.name LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const rows = db.prepare(`SELECT p.platform, p.sku, p.offer_id, p.name, p.price, p.finished_price,
      COALESCE(p.currency, 'RUB') currency, r.price planned_price, r.discount, r.status rule_status, r.last_result
    FROM sales p LEFT JOIN price_rules r ON r.platform=p.platform AND r.sku=COALESCE(p.sku,p.offer_id)
    ${whereSql} GROUP BY p.platform, p.sku, p.offer_id ORDER BY p.platform, p.name LIMIT 500`).all(...params);
  res.json({ rows, source: 'platform_sales_cache_and_local_price_rules' });
});

api.put('/prices/:platform/:sku', (req, res) => {
  const { price, discount = 0, min_price = null } = req.body || {};
  if (!Number.isFinite(Number(price)) || Number(price) < 0) return res.status(400).json({ error: '价格必须是非负数字' });
  const sku = String(req.params.sku);
  db.prepare(`INSERT INTO price_rules (platform, sku, price, discount, status, updated_at)
    VALUES (?, ?, ?, ?, 'draft', ?) ON CONFLICT(platform, sku) DO UPDATE SET
    price=excluded.price, discount=excluded.discount, status='draft', updated_at=excluded.updated_at`)
    .run(req.params.platform, sku, Number(price), Number(discount) || 0, new Date().toISOString());
  if (min_price !== null && Number.isFinite(Number(min_price))) {
    db.prepare('UPDATE products SET min_price=?, updated_at=? WHERE platform=? AND (external_id=? OR offer_id=?)')
      .run(Number(min_price), new Date().toISOString(), req.params.platform, sku, sku);
  }
  writeAudit('price_rule.draft', 'price_rule', `${req.params.platform}:${sku}`, { price: Number(price), discount: Number(discount) || 0 });
  res.json({ ok: true, status: 'draft', message: '已保存本地价格草稿，尚未下发平台' });
});

api.get('/analytics/sales', (req, res) => {
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
  const platform = req.query.platform;
  const where = [`${saleDay} >= date('now', '+3 hours', ?)`]; const params = [`-${days - 1} day`];
  if (platform) { where.push('platform=?'); params.push(platform); }
  const dailyRows = db.prepare(`SELECT ${saleDay} date, platform, currency,
      COALESCE(SUM(CASE WHEN is_cancel=0 AND is_return=0 THEN qty ELSE 0 END),0) units,
      ${saleRevenueSql()} revenue,
      COALESCE(SUM(CASE WHEN is_return=1 THEN qty ELSE 0 END),0) returns,
      COALESCE(SUM(CASE WHEN is_cancel=0 AND is_return=0 THEN 1 ELSE 0 END),0) sale_rows,
      COUNT(DISTINCT CASE WHEN is_cancel=0 AND is_return=0 AND order_id IS NOT NULL AND TRIM(order_id) <> '' THEN order_id END) linked_order_count,
      COUNT(DISTINCT CASE WHEN is_cancel=0 AND is_return=0 THEN COALESCE(sku,offer_id,nm_id) END) product_count
    FROM sales WHERE ${where.join(' AND ')} GROUP BY ${saleDay}, platform, currency ORDER BY date`).all(...params);
  const dailyOrderWhere = [`${orderDay} >= date('now', '+3 hours', ?)`];
  const dailyOrderParams = [`-${days - 1} day`];
  if (platform) { dailyOrderWhere.push('platform=?'); dailyOrderParams.push(platform); }
  const dailyOrderCounts = db.prepare(`SELECT ${orderDay} date, platform,
      COUNT(DISTINCT order_id) order_count
    FROM erp_orders WHERE ${dailyOrderWhere.join(' AND ')} GROUP BY ${orderDay}, platform`).all(...dailyOrderParams);
  const dailyOrderMap = new Map(dailyOrderCounts.map(row => [`${row.date}|${row.platform}`, Number(row.order_count || 0)]));
  const daily = dailyRows.map(r => ({
    ...r,
    order_count: dailyOrderMap.get(`${r.date}|${r.platform}`) || 0,
    reporting_currency: config.reportingCurrency,
    reporting_amount: convertToReporting(r.revenue, r.currency),
  }));
  const top = db.prepare(`SELECT platform, currency, COALESCE(sku,offer_id,nm_id) sku, MAX(name) name,
      SUM(CASE WHEN is_cancel=0 AND is_return=0 THEN qty ELSE 0 END) units,
      ${saleRevenueSql()} revenue
    FROM sales WHERE ${where.join(' AND ')} AND is_cancel=0 GROUP BY platform, currency, COALESCE(sku,offer_id,nm_id)
    ORDER BY revenue DESC LIMIT 100`).all(...params)
    .map(r => ({ ...r, reporting_currency: config.reportingCurrency, reporting_amount: convertToReporting(r.revenue, r.currency) }));
  const summary = db.prepare(`SELECT COUNT(DISTINCT CASE WHEN is_cancel=0 THEN order_id END) linked_order_count,
      COUNT(DISTINCT CASE WHEN is_cancel=0 AND is_return=0 THEN COALESCE(sku,offer_id,nm_id) END) product_count,
      SUM(CASE WHEN is_cancel=0 AND is_return=0 THEN qty ELSE 0 END) units
    FROM sales WHERE ${where.join(' AND ')}`).get(...params);
  const orderWhere = [`${orderDay} >= date('now', '+3 hours', ?)`];
  const orderParams = [`-${days - 1} day`];
  if (platform) { orderWhere.push('platform=?'); orderParams.push(platform); }
  const orderSummary = db.prepare(`SELECT COUNT(DISTINCT order_id) order_count,
      SUM(CASE WHEN status LIKE '%cancel%' OR status LIKE '%return%' OR canceled_at IS NOT NULL THEN 1 ELSE 0 END) cancelled_order_count
    FROM erp_orders WHERE ${orderWhere.join(' AND ')}`).get(...orderParams);
  res.json({ days, daily, top,
    summary: { ...summary, order_count: Number(orderSummary?.order_count || 0), linked_order_count: Number(summary?.linked_order_count || 0), cancelled_order_count: Number(orderSummary?.cancelled_order_count || 0) },
    rates: rateStatus(), source: 'sales_cache_plus_orders' });
});

api.get('/analytics/monthly-finance', (req,res) => {
  if (!['wb','ozon'].includes(req.query.platform)) return res.status(400).json({error:'请选择财务核算所属工作区'});
  res.json({rows:listMonthlyFinance(db,req.query.platform)});
});
api.get('/analytics/monthly-finance/:month', (req,res) => {
  if (!['wb','ozon'].includes(req.query.platform)) return res.status(400).json({error:'请选择财务核算所属工作区'});
  const report=getMonthlyFinance(db,req.query.platform,req.params.month);
  if (!report) return res.status(404).json({error:'当前平台暂无该月财务核算'});
  res.json({report});
});
api.get('/analytics/profit', (req, res) => {
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
  const platform = req.query.platform;
  const where = [`substr(s.date,1,10) >= date('now', ?)`]; const params = [`-${days - 1} day`];
  if (platform) { where.push('s.platform=?'); params.push(platform); }
  const rows = db.prepare(`SELECT s.platform, substr(s.date,1,10) date, s.currency,
      ${saleRevenueSql('s')} revenue,
      COALESCE(SUM(CASE WHEN s.is_cancel=0 AND s.is_return=0 THEN s.qty * COALESCE(p.cost_price, 0) ELSE 0 END),0) product_cost,
      COALESCE((SELECT SUM(c.amount) FROM costs c WHERE c.platform=s.platform AND c.date=substr(s.date,1,10)),0) extra_cost
    FROM sales s LEFT JOIN products p ON p.platform=s.platform AND p.external_id=COALESCE(s.nm_id,s.sku,s.offer_id)
    WHERE ${where.join(' AND ')} GROUP BY s.platform, substr(s.date,1,10), s.currency ORDER BY date`).all(...params)
    .map(r => ({ ...r, reporting_currency: config.reportingCurrency,
      reporting_revenue: convertToReporting(r.revenue, r.currency),
      gross_profit: r.revenue == null ? null : Number(r.revenue) - Number(r.product_cost) - Number(r.extra_cost), estimated: true }));
  res.json({ days, rows, reporting_currency: config.reportingCurrency, note: '利润为本地成本与费用配置的估算值，平台最终结算未接入时不等同于回款' });
});

api.get('/replenishment', (req, res) => {
  const result=replenishmentOverview(db,req.query.platform);
  const jobs=jobStatus().filter(job=>job.name===req.query.platform+':orders' || job.name===req.query.platform+':postings' || job.name===req.query.platform+':stocks');
  res.json({...result,jobs});
});

api.get('/returns', (req, res) => {
  const where = []; const params = [];
  if (req.query.platform) { where.push('platform=?'); params.push(req.query.platform); }
  if (req.query.status) { where.push('status=?'); params.push(req.query.status); }
  const rows = db.prepare(`SELECT * FROM returns ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY updated_at DESC LIMIT 500`).all(...params);
  res.json({ rows, source: 'platform_returns_and_local_records' });
});

api.get('/purchase-orders', (req, res) => {
  const rows = db.prepare(`SELECT p.*, s.name supplier_name, COALESCE(SUM(i.qty),0) item_qty,
      COALESCE(SUM(i.received_qty),0) received_qty
    FROM purchase_orders p LEFT JOIN suppliers s ON s.id=p.supplier_id
    JOIN purchase_items i ON i.purchase_order_id=p.id AND i.deleted_at IS NULL WHERE (? IS NULL OR i.platform=?) GROUP BY p.id ORDER BY p.created_at DESC`).all(req.query.platform || null,req.query.platform || null);
  res.json({ rows });
});

api.post('/purchase-orders', (req, res) => {
  const { supplier_id = null, expected_at = null, note = '', items = [] } = req.body || {};
  if (!Array.isArray(items) || !items.length) return res.status(400).json({ error: '采购单至少需要一个商品行' });
  if (req.query.platform && items.some(item => item.platform !== req.query.platform)) return res.status(400).json({error:'采购商品必须属于当前平台'});
  const now = new Date().toISOString();
  const poNumber = `PO-${now.slice(0,10).replaceAll('-', '')}-${String(Date.now()).slice(-6)}`;
  try {
    db.exec('BEGIN');
    const result = db.prepare(`INSERT INTO purchase_orders (po_number,supplier_id,status,expected_at,note,created_at,updated_at) VALUES (?,?, 'draft', ?, ?, ?, ?)`)
      .run(poNumber, supplier_id, expected_at, note, now, now);
    for (const item of items) {
      db.prepare(`INSERT INTO purchase_items (purchase_order_id,platform,sku,name,qty,unit_cost) VALUES (?,?,?,?,?,?)`)
        .run(Number(result.lastInsertRowid), item.platform || null, item.sku || null, item.name || null, Number(item.qty) || 0, Number(item.unit_cost) || 0);
    }
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  writeAudit('purchase_order.create', 'purchase_order', poNumber, { items: items.length });
  res.status(201).json({ ok: true, po_number: poNumber });
});

api.get('/alerts', (req, res) => {
  const threshold = stockThreshold(req);
  const low = db.prepare(`SELECT platform, 'low_stock' type, 'warning' severity, '库存预警' title,
    platform || ' / ' || COALESCE(nm_id,sku,offer_id) || ' 当前可售 ' || SUM(qty_available) || ' 件' message,
    'open' status, platform || '|' || COALESCE(nm_id,sku,offer_id) source_key, MAX(updated_at) created_at
    FROM platform_stocks GROUP BY platform, COALESCE(nm_id,sku,offer_id) HAVING SUM(qty_available) <= ?`).all(threshold);
  const failed = db.prepare(`SELECT platform, 'sync_failed' type, 'danger' severity, '采集失败' title,
    job || ': ' || COALESCE(error,'未知错误') message, 'open' status, job source_key, finished_at created_at
    FROM sync_runs WHERE ok=0 AND (? IS NULL OR platform=?) ORDER BY id DESC LIMIT 20`).all(req.query.platform || null,req.query.platform || null);
  res.json({ rows: [...low, ...failed].sort((a,b) => String(b.created_at).localeCompare(String(a.created_at))) });
});
api.get('/sync', (req, res) => {
  const runs = db.prepare(`SELECT * FROM sync_runs WHERE (? IS NULL OR platform=?) ORDER BY id DESC LIMIT 80`).all(req.query.platform || null,req.query.platform || null);
  const batches = db.prepare(`SELECT * FROM sync_batches WHERE (? IS NULL OR platform=?) ORDER BY id DESC LIMIT 80`).all(req.query.platform || null,req.query.platform || null);
  res.json({ jobs: jobStatus(), runs, batches, creds: credsStatus(), intervals: config.intervals });
});

api.post('/sync/run/:job', async (req, res) => {
  try {
    const result = await runJob(req.params.job);
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(502).json({ ok: false, error: e.message });
  }
});

// Ozon FBS 发货标记（写操作，前端有二次确认）
api.post('/ozon/ship', async (req, res) => {
  const { posting_number, tracking_numbers } = req.body || {};
  if (!posting_number) return res.status(400).json({ error: '缺少 posting_number' });
  try {
    const result = await ozon.shipFbsPosting(posting_number, tracking_numbers);
    runJob('ozon:postings').catch(() => {});
    res.json({ ok: true, result });
  } catch (e) {
    res.status(502).json({ ok: false, error: e.message });
  }
});

api.get('/settings', (req, res) => {
  res.json({ stock_threshold: stockThreshold(req) });
});

api.put('/settings', (req, res) => {
  const { stock_threshold } = req.body || {};
  if (Number.isFinite(Number(stock_threshold)) && Number(stock_threshold) >= 0) {
    kvSet(req.query.platform ? 'stock_threshold_'+req.query.platform : 'stock_threshold', Number(stock_threshold));
  }
  res.json({ stock_threshold: stockThreshold(req) });
});

function safeJson(s) { try { return s ? JSON.parse(s) : null; } catch { return null; } }
