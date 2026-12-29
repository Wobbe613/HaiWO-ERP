import { moscowDay } from '../domain/moscow.js';
// Ozon 采集：FBS/FBO 订单、库存、财务流水 → 统一表
import * as ozon from '../connectors/ozon.js';
import { db, upsertOrder, upsertSale, upsertStock, upsertFinance, kvGet, kvSet } from '../db.js';
import { saveOzonCatalog, ozonStockRows, replaceOzonStocks } from '../domain/ozon-workspace.js';
import { broadcast } from '../ws.js';
import { config } from '../config.js';
import { parseMoney, normalizeQuantity, isCancelledStatus, isCompletedSale, deliveredAt } from '../domain/normalization.js';

const DEFAULT_WINDOW_DAYS = 30;
const OVERLAP_HOURS = 12;

function ozonReady() {
  return /^\d+$/.test(config.ozon.clientId) && Boolean(config.ozon.apiKey);
}

function warehouseOf(p) {
  return p.analytics_data?.storage || p.analytics_data?.warehouse || p.analytics_data?.warehouse_name || p.warehouse_name || null;
}

function mapPosting(p, fulfillment) {
  const products = (p.products || []).map(x => {
    const money = parseMoney(x.price, 'RUB');
    const quantity = normalizeQuantity(x.quantity);
    return {
      sku: x.sku != null ? String(x.sku) : null,
      offer_id: x.offer_id || null,
      name: x.name || null,
      price: money.amount,
      currency: money.currency,
      quantity,
      line_total: money.amount == null ? null : money.amount * quantity,
    };
  });
  const total = products.length && products.every(x => x.line_total != null)
    ? products.reduce((sum, x) => sum + x.line_total, 0) : null;
  const currency = products.find(x => x.currency)?.currency || p.financial_data?.products?.[0]?.currency || 'RUB';
  const cancelled = isCancelledStatus(p.status, p);
  return {
    platform: 'ozon', order_id: String(p.posting_number), posting_number: String(p.posting_number),
    status: p.status || '', fulfillment, warehouse: warehouseOf(p),
    created_at: p.created_at || p.in_process_at || null,
    shipped_at: p.shipment_date || p.shipment_date_time || null,
    delivered_at: deliveredAt(p),
    canceled_at: cancelled ? (p.cancellation?.cancel_date || p.canceled_at || p.in_process_at || null) : null,
    price: total, currency, source_amount: total, source_currency: currency,
    products_json: JSON.stringify(products), raw_json: JSON.stringify(p),
  };
}

export async function syncOzonPostings() {
  if (!ozonReady()) return 0;
  const cursorKey = 'ozon_postings_since';
  // Re-read the full recent window: older postings can change status after an incremental cursor.
  const base = Date.now() - 35 * 86400e3;
  const since = new Date(base - OVERLAP_HOURS * 3600e3).toISOString();
  const until = new Date().toISOString();
  const fbs = await ozon.fetchFbsPostings(since, until);
  const fbo = await ozon.fetchFboPostings(since, until);
  const postings = [...fbs.map(p => [p, 'fbs']), ...fbo.map(p => [p, 'fbo'])];
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const [p, fulfillment] of postings) upsertOrder(mapPosting(p, fulfillment));
    for (const [p] of postings) {
      const cancelled = isCancelledStatus(p.status, p);
      if(!cancelled && !isCompletedSale(p.status,p)){
        db.prepare("DELETE FROM sales WHERE platform='ozon' AND order_id=?").run(String(p.posting_number));
        continue;
      }
      for (const x of p.products || []) {
        const money = parseMoney(x.price, 'RUB');
        const qty = normalizeQuantity(x.quantity);
        const lineTotal = money.amount == null ? null : money.amount * qty;
        upsertSale({
          platform: 'ozon', sale_id: `${p.posting_number}_${x.sku ?? x.offer_id ?? 'item'}`,
          order_id: String(p.posting_number), source_order_id: String(p.posting_number),
          source_posting_number: String(p.posting_number), nm_id: null,
          sku: x.sku != null ? String(x.sku) : null, offer_id: x.offer_id || null,
          name: x.name || null, brand: null, subject: null, size: null,
          price: money.amount, finished_price: lineTotal, currency: money.currency || 'RUB',
          source_amount: lineTotal, source_currency: money.currency || 'RUB', qty,
          is_return: /return|returned/.test(String(p.status || '').toLowerCase()) ? 1 : 0,
          is_cancel: cancelled ? 1 : 0, warehouse: warehouseOf(p),
          date: p.created_at || p.in_process_at || null,
          raw_json: JSON.stringify({ posting: p, product: x }),
        });
      }
    }
    kvSet(cursorKey, until);
    kvSet('ozon_postings_window',JSON.stringify({dateFrom:moscowDay(since),dateTo:moscowDay(until),completedAt:until}));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  broadcast({ type: 'data_changed', scope: 'orders', platform: 'ozon' });
  return postings.length;
}

export async function syncOzonStocks() {
  if (!ozonReady()) return 0;
  const items = await ozon.fetchStocks();
  replaceOzonStocks(db,ozonStockRows(items),upsertStock);
  broadcast({ type: 'data_changed', scope: 'stocks', platform: 'ozon' });
  return (items || []).length;
}

export async function syncOzonProducts(){
 if(!ozonReady())throw new Error('Ozon 凭证未配置');
 const list=await ozon.fetchCatalog(),cards=await ozon.fetchProductCards(list.map(x=>String(x.product_id))),prices=await ozon.fetchPrices();
 saveOzonCatalog(db,cards,prices);kvSet('ozon_catalog_window',JSON.stringify({count:cards.length,completedAt:new Date().toISOString()}));
 broadcast({type:'data_changed',scope:'products',platform:'ozon'});return cards.length;
}
export async function syncOzonPromotions(){
 if(!ozonReady())throw new Error('Ozon 凭证未配置');const actions=await ozon.fetchActions(),result=[];
 for(const action of actions){const joined=await ozon.fetchActionProducts(action.id,'products'),candidates=await ozon.fetchActionProducts(action.id,'candidates');result.push({action,joined,candidates});}
 db.prepare('INSERT INTO ozon_cache VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET raw_json=excluded.raw_json,updated_at=excluded.updated_at').run('promotions',JSON.stringify(result),new Date().toISOString());
 broadcast({type:'data_changed',scope:'promotions',platform:'ozon'});return result.length;
}

async function accrualTypeNames() {
  const cached = kvGet('ozon_accrual_types');
  if (cached) { try { return JSON.parse(cached); } catch {} }
  try {
    const data = await ozon.fetchFinanceAccrualTypes();
    const map = {};
    for (const t of data?.accrual_types || []) map[t.id] = t.description || t.name || null;
    kvSet('ozon_accrual_types', JSON.stringify(map));
    return map;
  } catch { return {}; }
}

export async function syncOzonFinance() {
  if (!ozonReady()) return 0;
  const cursorKey = 'ozon_finance_since';
  const prior = kvGet(cursorKey);
  const base = prior ? new Date(prior).getTime() : Date.now() - 30 * 86400e3;
  const since = new Date(base - OVERLAP_HOURS * 3600e3);
  const until = new Date();
  const types = await accrualTypeNames();
  const accruals = await ozon.fetchFinanceAccruals(since.toISOString(), until.toISOString());
  for (const a of accruals || []) {
    const money = parseMoney(a.total_amount?.amount, a.total_amount?.currency || 'RUB');
    const category = a.accrued_category || null;
    const typeId = a.non_item_fee?.type_id ?? a.item_fees?.fees?.[0]?.fees?.[0]?.type_id
      ?? a.posting?.products?.[0]?.services?.[0]?.type_id ?? null;
    const typeName = typeId != null ? (types[typeId] || `type_${typeId}`) : (category ? category.toLowerCase() : null);
    upsertFinance({
      platform: 'ozon',
      txn_id: String(a.accrual_id ?? `${a.date}_${typeName}_${money.amount}`),
      date: a.date || null,
      type: typeName,
      amount: money.amount,
      comment: a.unit_number || (category ? category.toLowerCase() : null),
      raw_json: JSON.stringify(a),
    });
  }
  kvSet(cursorKey, until.toISOString());
  broadcast({ type: 'data_changed', scope: 'finance', platform: 'ozon' });
  return (accruals || []).length;
}
