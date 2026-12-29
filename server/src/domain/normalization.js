export function parseMoney(value, fallbackCurrency = null) {
  if (value == null || value === '') return { amount: null, currency: fallbackCurrency, inferred: Boolean(fallbackCurrency) };
  if (typeof value === 'object') {
    const amount = Number(value.amount ?? value.value ?? value.price ?? value.sum);
    return {
      amount: Number.isFinite(amount) ? amount : null,
      currency: normalizeCurrency(value.currency ?? value.currency_code ?? fallbackCurrency, fallbackCurrency),
      inferred: !value.currency && Boolean(fallbackCurrency),
    };
  }
  const amount = Number(String(value).replace(/\s/g, '').replace(',', '.'));
  return { amount: Number.isFinite(amount) ? amount : null, currency: fallbackCurrency, inferred: Boolean(fallbackCurrency) };
}

export function normalizeCurrency(value, fallback = null) {
  const currency = String(value || fallback || '').trim().toUpperCase();
  return currency || null;
}

export function normalizeQuantity(value, fallback = 1) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function canonicalProductKey(platform, fields = {}) {
  const p = String(platform || '').toLowerCase();
  if (p === 'wb') {
    if (fields.nm_id != null && String(fields.nm_id) !== '') return `wb:nm:${fields.nm_id}`;
    if (fields.offer_id) return `wb:offer:${fields.offer_id}`;
    if (fields.sku) return `wb:sku:${fields.sku}`;
  } else {
    if (fields.offer_id) return `ozon:offer:${fields.offer_id}`;
    if (fields.sku) return `ozon:sku:${fields.sku}`;
    if (fields.nm_id != null && String(fields.nm_id) !== '') return `ozon:product:${fields.nm_id}`;
  }
  return `${p || 'unknown'}:unknown`;
}

export function canonicalWarehouseKey(platform, fields = {}) {
  const p = String(platform || '').toLowerCase();
  const id = fields.warehouse_id ?? fields.warehouseId ?? fields.warehouse_code;
  const name = fields.warehouse_name ?? fields.warehouse ?? fields.storage;
  if (id != null && String(id) !== '') return `${p}:warehouse:${id}`;
  if (name) return `${p}:warehouse-name:${String(name).trim()}`;
  return `${p}:product-level`;
}

export function postingStatus(value) {
  return String(value || '').trim().toLowerCase();
}

export function isCancelledStatus(status, raw = {}) {
  const s = postingStatus(status);
  const flag=v=>v===true || v===1 || v==='1' || v==='true';
  const cancellation=raw.cancellation;
  return flag(raw.is_cancel) || flag(raw.is_cancelled) || flag(cancellation)
    || Number(cancellation?.cancel_reason_id)>0 || Boolean(cancellation?.cancel_date)
    || /cancel|canceled|cancelled|not_accepted|rejected|returned|return/.test(s);
}

export function isCompletedSale(status, raw = {}) {
  if (isCancelledStatus(status, raw)) return false;
  const s = postingStatus(status);
  return ['delivered', 'completed', 'sold', 'sale', 'processed'].includes(s)
    || Boolean(raw.is_buyout || raw.isBuyout || raw.is_sale || raw.isSale);
}

export function deliveredAt(posting) {
  const s = postingStatus(posting.status);
  if (!['delivered', 'completed', 'sold', 'sale'].includes(s)) return null;
  return posting.delivered_date || posting.delivered_at || posting.delivery_date || null;
}

export function moneyToReport(amount, fromCurrency, rate, unit = 1) {
  if (amount == null || !fromCurrency || !rate) return null;
  if (fromCurrency === 'CNY') return Number(amount);
  const n = Number(amount) * Number(rate) / Number(unit || 1);
  return Number.isFinite(n) ? n : null;
}
