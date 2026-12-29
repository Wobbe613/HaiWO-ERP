import { moscowDay } from './moscow.js';

// Resume across days when the local ERP was offline, retaining a two-day overlap.
export function statisticsLookback(lastSuccess, now = new Date()) {
  const last = moscowDay(lastSuccess);
  const today = moscowDay(now.toISOString());
  if (!last || last > today) return 90;
  return Math.min(90, 2 + (Date.parse(today) - Date.parse(last)) / 86400000);
}

import { parseMoney } from './normalization.js';

const bool = value => value === true || value === 1
  || typeof value === 'string' && ['true', '1'].includes(value.trim().toLowerCase());

function identifier(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (typeof value === 'number' && (!Number.isFinite(value) || value <= 0)) return null;
  const id = String(value).trim();
  return !id || ['0', 'null', 'undefined', 'unknown'].includes(id.toLowerCase()) ? null : id;
}

function record(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('WB 记录格式异常：需要订单或销售对象');
  return raw;
}

function money(...values) {
  for (const value of values) {
    if (value == null || value === '' || typeof value === 'string' && !value.trim()) continue;
    const parsed = parseMoney(value, 'RUB');
    if (parsed.amount != null && Number.isFinite(parsed.amount)) return parsed;
  }
  return { amount: null, currency: 'RUB' };
}

function isCancelled(raw) {
  return [raw.isCancel, raw.is_cancel, raw.isCancelled, raw.is_cancelled].some(bool)
    || /cancel|canceled|cancelled|not_accepted|rejected/i.test(String(raw.status || ''));
}

function eventDate(...values) {
  return values.find(value => typeof value === 'string' && value.trim() && !/^0001-01-01/.test(value)) || null;
}

function fulfillment(raw) {
  const warehouseType = String(raw.warehouseType || '').toLowerCase();
  if (warehouseType.includes('продавца')) return 'fbs';
  if (warehouseType.includes('wb')) return 'fbo';
  const type = String(raw.deliveryType || raw.fulfillmentType || raw.orderType || '').toLowerCase();
  if (type.includes('fbs')) return 'fbs';
  if (type.includes('fbo') || type.includes('fbw')) return 'fbo';
  return null;
}

function quantity(raw) {
  const value = Number(raw.quantity ?? 1);
  return Number.isFinite(value) && value > 0 ? value : 1;
}

export function mapWbOrder(input) {
  const raw = record(input);
  const srid = identifier(raw.srid);
  const odid = identifier(raw.odid);
  const orderId = srid || odid;
  if (!orderId) throw new Error('WB 订单缺少有效 srid/odid，已停止写入');
  // Statistics API prices are already in currency units, not kopecks.
  // Order amount uses the seller-discounted price; buyer-paid and settled amounts differ.
  const amount = money(raw.priceWithDisc, raw.totalPrice);
  const cancelled = isCancelled(raw);
  return {
    platform: 'wb', order_id: orderId, posting_number: srid,
    status: cancelled ? 'cancelled' : String(raw.status || 'new'),
    fulfillment: fulfillment(raw), warehouse: raw.warehouseName || raw.warehouse || null,
    created_at: eventDate(raw.date, raw.lastChangeDate),
    shipped_at: eventDate(raw.shippedAt, raw.shipped_at),
    delivered_at: eventDate(raw.deliveredAt, raw.delivered_at),
    canceled_at: cancelled ? eventDate(raw.cancelDate, raw.cancelDt, raw.canceled_at, raw.lastChangeDate, raw.date) : null,
    price: amount.amount, currency: amount.currency,
    source_amount: amount.amount, source_currency: amount.currency,
    products_json: JSON.stringify([{
      nmId: identifier(raw.nmId ?? raw.nmID),
      chrtId: identifier(raw.chrtId ?? raw.chrtID), sku: identifier(raw.barcode), offer_id: raw.supplierArticle || null,
      name: raw.subject || raw.name || null, brand: raw.brand || null,
      size: raw.techSize ?? raw.size ?? null,
      price: amount.amount, currency: amount.currency, quantity: quantity(raw),
      isCancel: cancelled,
    }]),
    raw_json: JSON.stringify(raw),
  };
}

export function mapWbSale(input) {
  const raw = record(input);
  const saleId = identifier(raw.saleID ?? raw.sale_id);
  if (!saleId) throw new Error('WB 销售记录缺少有效 saleID，已停止写入');
  const srid = identifier(raw.srid);
  const odid = identifier(raw.odid);
  const sellerPrice = money(raw.priceWithDisc, raw.totalPrice, raw.price);
  // This is buyer-paid turnover. Keep the seller price separate in price.
  const buyerPrice = money(raw.finishedPrice, raw.price);
  const returned = bool(raw.isReturn) || bool(raw.is_return) || /^R/i.test(saleId);
  return {
    platform: 'wb', sale_id: saleId, order_id: srid || odid,
    source_order_id: odid, source_posting_number: srid,
    nm_id: identifier(raw.nmId ?? raw.nmID), sku: identifier(raw.barcode),
    offer_id: raw.supplierArticle || null, name: raw.subject || raw.name || null,
    brand: raw.brand || null, subject: raw.subject || null,
    size: raw.techSize ?? raw.size ?? null,
    price: sellerPrice.amount, finished_price: buyerPrice.amount,
    currency: buyerPrice.currency, source_amount: buyerPrice.amount,
    source_currency: buyerPrice.currency, qty: quantity(raw),
    is_return: returned ? 1 : 0, is_cancel: isCancelled(raw) ? 1 : 0,
    warehouse: raw.warehouseName || raw.warehouse || null,
    date: eventDate(raw.date, raw.lastChangeDate), raw_json: JSON.stringify(raw),
  };
}
