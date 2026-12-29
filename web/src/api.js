import {client} from './team.js';
import { activeId } from './shops.js';
import { workspace } from './workspace.js';
async function req(path, options = {}) {
  const scopedUrl = new URL(path, window.location.origin);
  scopedUrl.searchParams.set('platform', workspace.value);
  const res = await fetch(scopedUrl.pathname + scopedUrl.search, {
    headers: { 'Content-Type': 'application/json', 'X-ERP-Shop': activeId.value, 'X-Haiwo-Client':client },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export const api = {
  ozonProducts:(params={},options={})=>req('/api/ozon/products?'+new URLSearchParams(params),options),
  ozonProductDetail:(id,options={})=>req('/api/ozon/products/'+encodeURIComponent(id),options),
  saveOzonProductLocal:(id,body)=>req('/api/ozon/products/'+encodeURIComponent(id)+'/local',{method:'PUT',body:JSON.stringify(body)}),
  ozonPromotions:(options={})=>req('/api/ozon/promotions',options),
  ozonPromotionDetail:(id,options={})=>req('/api/ozon/promotions/'+encodeURIComponent(id),options),
  ozonFunnel:(params={},options={})=>req('/api/ozon/funnel?'+new URLSearchParams(params),options),
  syncOzonFunnel:params=>req('/api/ozon/funnel/sync?'+new URLSearchParams(params),{method:'POST'}),
  wbFunnel: (params={},options={}) => req('/api/wb/funnel?'+new URLSearchParams(params),options),
  syncWbFunnel: params => req('/api/wb/funnel/sync?'+new URLSearchParams(params),{method:'POST'}),
  wbPromotions: (options={}) => req('/api/wb/promotions',options),
  wbPromotionDetail: (id,options={}) => req('/api/wb/promotions/'+encodeURIComponent(id),options),
  wbProducts: (params={}, options={}) => req('/api/wb/products?'+new URLSearchParams(params),options),
  wbProductDetail: (id,options={}) => req('/api/wb/products/'+encodeURIComponent(id),options),
  saveWbProductLocal: (id,body) => req('/api/wb/products/'+encodeURIComponent(id)+'/local',{method:'PUT',body:JSON.stringify(body)}),
  rates: () => req('/api/rates'),
  rateStatus: () => req('/api/rates/status'),
  reconciliation: () => req('/api/reconciliation'),
  dashboard: (params = {}, options = {}) => req('/api/dashboard?' + new URLSearchParams(params), options),
  orders: (params) => req('/api/orders?' + new URLSearchParams(params)),
  orderDetail: (platform, id) => req(`/api/orders/${platform}/${encodeURIComponent(id)}`),
  orderTimeline: (platform, id) => req(`/api/orders/${platform}/${encodeURIComponent(id)}/timeline`),
  orderKanban: () => req('/api/orders/kanban'),
  stocks: (params={},options={}) => req('/api/stocks?' + new URLSearchParams(params),options),
  products: (params) => req('/api/products?' + new URLSearchParams(params)),
  productDetail: (platform, id) => req(`/api/products/${platform}/${encodeURIComponent(id)}`),
  prices: (params) => req('/api/prices?' + new URLSearchParams(params)),
  savePrice: (platform, sku, body) => req(`/api/prices/${platform}/${encodeURIComponent(sku)}`, { method: 'PUT', body: JSON.stringify(body) }),
  returns: (params) => req('/api/returns?' + new URLSearchParams(params)),
  replenishment: (options={}) => req('/api/replenishment',options),
  purchaseOrders: () => req('/api/purchase-orders'),
  purchaseLedger: (options={},deleted=false) => req('/api/purchase-ledger'+(deleted?'?deleted=1':''),options),
  createPurchaseLine: body => req('/api/purchase-ledger',{method:'POST',body:JSON.stringify(body)}),
  updatePurchaseLine: (id,body) => req('/api/purchase-ledger/'+encodeURIComponent(id),{method:'PUT',body:JSON.stringify(body)}),
  deletePurchaseLine: (id,revision) => req('/api/purchase-ledger/'+encodeURIComponent(id),{method:'DELETE',body:JSON.stringify({revision})}),
  restorePurchaseLine: (id,revision) => req('/api/purchase-ledger/'+encodeURIComponent(id)+'/restore',{method:'POST',body:JSON.stringify({revision})}),
  createPurchaseOrder: (body) => req('/api/purchase-orders', { method: 'POST', body: JSON.stringify(body) }),
  salesAnalytics: (params) => req('/api/analytics/sales?' + new URLSearchParams(params)),
  profit: (params) => req('/api/analytics/profit?' + new URLSearchParams(params)),
  monthlyFinance: (options={}) => req('/api/analytics/monthly-finance',options),
  monthlyFinanceDetail: (month,options={}) => req('/api/analytics/monthly-finance/'+encodeURIComponent(month),options),
  finance: (params = {}, options = {}) => req('/api/finance?' + new URLSearchParams(params), options),
  alerts: () => req('/api/alerts'),
  capabilities: () => req('/api/capabilities'),
  sync: () => req('/api/sync'),
  runJob: (job) => req(`/api/sync/run/${job}`, { method: 'POST' }),
  shipOzon: (postingNumber) => req('/api/ozon/ship', {
    method: 'POST',
    body: JSON.stringify({ posting_number: postingNumber }),
  }),
  settings: () => req('/api/settings'),
  saveSettings: (s) => req('/api/settings', { method: 'PUT', body: JSON.stringify(s) }),
};
