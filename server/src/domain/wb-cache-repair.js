import { mapWbOrder, mapWbSale } from './wb-records.js';

const MIGRATION_KEY = 'wb_records_mapping_v2';
const SAVEPOINT = 'repair_wb_records_mapping_v2';

const orderFields = [
  'posting_number', 'status', 'fulfillment', 'warehouse', 'created_at', 'shipped_at',
  'delivered_at', 'canceled_at', 'price', 'currency', 'source_amount', 'source_currency',
  'products_json', 'reporting_amount', 'rate_id', 'conversion_policy', 'updated_at',
];
const saleFields = [
  'order_id', 'source_order_id', 'source_posting_number', 'nm_id', 'sku', 'offer_id',
  'name', 'brand', 'subject', 'size', 'price', 'finished_price', 'currency',
  'source_amount', 'source_currency', 'qty', 'is_return', 'is_cancel', 'warehouse',
  'date', 'reporting_amount', 'rate_id', 'conversion_policy', 'updated_at',
];

function statement(db, table, fields) {
  return db.prepare(`UPDATE ${table} SET ${fields.map(field => `${field}=@${field}`).join(', ')}
    WHERE id=@id AND platform='wb'`);
}

function parameters(fields, values, id) {
  return Object.fromEntries([...fields.map(field => [field, values[field] ?? null]), ['id', id]]);
}

function decodeMetadata(value) {
  try { return JSON.parse(value); } catch { return { legacyMarker: true }; }
}

/** Repair only cached WB records; preserve primary keys and never call platform APIs. */
export function repairWbCache(db) {
  db.exec(`SAVEPOINT ${SAVEPOINT}`);
  try {
    const previous = db.prepare('SELECT v FROM kv WHERE k=?').get(MIGRATION_KEY);
    if (previous) {
      db.exec(`RELEASE SAVEPOINT ${SAVEPOINT}`);
      return { applied: false, orders: 0, sales: 0, skipped: 0, metadata: decodeMetadata(previous.v) };
    }

    const orders = db.prepare("SELECT * FROM orders WHERE platform='wb' ORDER BY id").all();
    const sales = db.prepare("SELECT * FROM sales WHERE platform='wb' ORDER BY id").all();
    const updateOrder = statement(db, 'orders', orderFields);
    const updateSale = statement(db, 'sales', saleFields);
    const result = {
      applied: true, orders: 0, sales: 0, skipped: 0, skippedOrders: 0,
      skippedSales: 0, incomplete: false, repairedAt: new Date().toISOString(),
    };
    const existingOrderIds = new Set(orders.map(row => row.order_id));
    const orderAliases = new Map(orders.map(row => [row.order_id, row.order_id]));

    for (const row of orders) {
      let mapped;
      try { mapped = mapWbOrder(JSON.parse(row.raw_json)); }
      catch { result.skippedOrders++; continue; }
      // Legacy rows can be keyed by odid. Reuse their original key when relinking sales.
      if (!orderAliases.has(mapped.order_id)) orderAliases.set(mapped.order_id, row.order_id);
      if (mapped.posting_number && !orderAliases.has(mapped.posting_number)) orderAliases.set(mapped.posting_number, row.order_id);
      const manualStatus = row.status && !['new', 'cancelled', 'canceled'].includes(row.status.toLowerCase());
      const values = {
        posting_number: mapped.posting_number ?? row.posting_number,
        status: manualStatus ? row.status : mapped.status,
        fulfillment: mapped.fulfillment ?? row.fulfillment,
        warehouse: mapped.warehouse ?? row.warehouse,
        created_at: mapped.created_at ?? row.created_at,
        shipped_at: mapped.shipped_at ?? row.shipped_at,
        delivered_at: mapped.delivered_at ?? row.delivered_at,
        canceled_at: mapped.canceled_at,
        price: mapped.price ?? row.price,
        currency: mapped.currency ?? row.currency,
        source_amount: mapped.source_amount ?? row.source_amount,
        source_currency: mapped.source_currency ?? row.source_currency,
        products_json: mapped.products_json,
        reporting_amount: null, rate_id: null,
        conversion_policy: 'wb_order_seller_discounted_v2', updated_at: result.repairedAt,
      };
      updateOrder.run(parameters(orderFields, values, row.id));
      result.orders++;
    }

    for (const row of sales) {
      let mapped;
      try { mapped = mapWbSale(JSON.parse(row.raw_json)); }
      catch { result.skippedSales++; continue; }
      const orderId = existingOrderIds.has(mapped.order_id) ? mapped.order_id
        : orderAliases.get(mapped.order_id) ?? orderAliases.get(mapped.source_posting_number)
          ?? (existingOrderIds.has(row.order_id) ? row.order_id : mapped.order_id ?? row.order_id);
      const values = {
        ...mapped, order_id: orderId,
        source_order_id: mapped.source_order_id ?? row.source_order_id,
        source_posting_number: mapped.source_posting_number ?? row.source_posting_number,
        nm_id: mapped.nm_id ?? row.nm_id, sku: mapped.sku ?? row.sku,
        offer_id: mapped.offer_id ?? row.offer_id, name: mapped.name ?? row.name,
        brand: mapped.brand ?? row.brand, subject: mapped.subject ?? row.subject,
        size: mapped.size ?? row.size,
        warehouse: mapped.warehouse ?? row.warehouse, date: mapped.date ?? row.date,
        reporting_amount: null, rate_id: null,
        conversion_policy: 'wb_sale_buyer_paid_v2', updated_at: result.repairedAt,
      };
      updateSale.run(parameters(saleFields, values, row.id));
      result.sales++;
    }

    result.skipped = result.skippedOrders + result.skippedSales;
    result.incomplete = result.skipped > 0;
    db.prepare('INSERT INTO kv(k,v) VALUES (?,?)').run(MIGRATION_KEY, JSON.stringify(result));
    db.exec(`RELEASE SAVEPOINT ${SAVEPOINT}`);
    return result;
  } catch (error) {
    db.exec(`ROLLBACK TO SAVEPOINT ${SAVEPOINT}`);
    db.exec(`RELEASE SAVEPOINT ${SAVEPOINT}`);
    throw error;
  }
}
