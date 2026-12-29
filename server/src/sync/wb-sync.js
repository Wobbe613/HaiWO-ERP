import {installWbPromotions,saveWbPromotions} from '../domain/wb-promotions.js';
import {fetchWbPromotionCalendar} from '../connectors/wb-promotions.js';
import { installWbCatalog,saveWbCatalog } from '../domain/wb-catalog.js';
// WB operational statistics and published realization reports use separate money definitions.
import * as wb from '../connectors/wildberries.js';
import { db, kvGet, kvSet, upsertOrder, upsertSale, upsertStock, upsertFinance } from '../db.js';
import { broadcast } from '../ws.js';
import { aggregateWbStocks } from '../domain/wb-stocks.js';
import { replaceWbStockSnapshot } from '../domain/wb-stock-snapshot.js';
import { mapWbOrder, mapWbSale, statisticsLookback } from '../domain/wb-records.js';
import { mapWbFinance } from '../domain/wb-finance.js';
import { replaceWbLiveOrders } from '../domain/wb-live-orders.js';

function transaction(work) {
  db.exec('BEGIN IMMEDIATE');
  try { work(); db.exec('COMMIT'); }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}

export async function syncWbSales() {
  const historyKey = 'wb_sales_history_90d_v3';
  const rows = await wb.fetchSales(statisticsLookback(kvGet(historyKey)));
  const sales = rows.map(mapWbSale);
  transaction(() => {
    for (const row of sales) upsertSale(row);
    kvSet(historyKey, new Date().toISOString());
  });
  broadcast({ type: 'data_changed', scope: 'sales', platform: 'wb' });
  return sales.length;
}

export async function syncWbOrders() {
  const historyKey = 'wb_orders_history_90d_v3';
  const rows = await wb.fetchOrders(statisticsLookback(kvGet(historyKey)));
  const orders = rows.map(mapWbOrder);
  transaction(() => {
    for (const row of orders) upsertOrder(row);
    kvSet(historyKey, new Date().toISOString());
  });
  const snapshot = await wb.fetchOrderFeed();
  const coverage = replaceWbLiveOrders(db, snapshot);
  broadcast({ type: 'data_changed', scope: 'orders', platform: 'wb' });
  return coverage.records;
}

export async function syncWbStocks() {
  const stocks = aggregateWbStocks(await wb.fetchStocks());
  replaceWbStockSnapshot(db, stocks, upsertStock);
  broadcast({ type: 'data_changed', scope: 'stocks', platform: 'wb' });
  return stocks.length;
}

export async function syncWbFinance() {
  const report = await wb.fetchFinanceDetails(30);
  const records = report.rows.map(mapWbFinance);
  transaction(() => {
    for (const row of records) upsertFinance(row);
    kvSet('wb_finance_window', JSON.stringify({
      dateFrom: report.dateFrom, dateTo: report.dateTo, period: report.period,
      records: records.length, completedAt: new Date().toISOString(),
    }));
  });
  broadcast({ type: 'data_changed', scope: 'finance', platform: 'wb' });
  return records.length;
}

export async function syncWbProducts() {
  installWbCatalog(db);
  const cards=await wb.fetchProductCards();
  let prices=null,priceError='';
  try { prices=await wb.fetchProductPrices(); } catch(error) { priceError=error.message; }
  saveWbCatalog(db,cards,prices);
  kvSet('wb_catalog_price_error',priceError);
  broadcast({type:'data_changed',scope:'products',platform:'wb'});
  return cards.length;
}

export async function syncWbPromotions() {
  installWbPromotions(db);
  const snapshot=await fetchWbPromotionCalendar();
  const prices=await wb.fetchProductPrices();
  saveWbPromotions(db,{...snapshot,prices});
  broadcast({type:'data_changed',scope:'promotions',platform:'wb'});
  return snapshot.promotions.length;
}
