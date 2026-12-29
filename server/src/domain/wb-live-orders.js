const WINDOW_KEY = 'wb_live_orders_window';
const STATES = { created: 'new', buyout: 'sold', cancel: 'cancelled', return: 'returned', returnDefective: 'returned' };
const NORMAL_STATES = new Set(['new', 'sold', 'cancelled', 'canceled', 'returned']);
const quote = name => '"' + String(name).replaceAll('"', '""') + '"';

function columns(db, table) {
  return db.prepare(`PRAGMA table_info(${quote(table)})`).all();
}

function validCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

function moscowTimestamp(value, field, required = true) {
  if (value == null || value === '') {
    if (!required) return null;
    throw new Error(`WB 实时订单缺少 ${field}`);
  }
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/.test(value)
    || !validCalendarDate(value.slice(0, 10))) throw new Error(`WB 实时订单 ${field} 日期无效`);
  const clock = value.slice(11, 19).split(':').map(Number);
  if (clock[0] > 23 || clock[1] > 59 || clock[2] > 59) throw new Error(`WB 实时订单 ${field} 时间无效`);
  const source = /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : value + '+03:00';
  const timestamp = Date.parse(source);
  if (!Number.isFinite(timestamp)) throw new Error(`WB 实时订单 ${field} 日期无效`);
  return new Date(timestamp + 3 * 3600000).toISOString().slice(0, -1) + '+03:00';
}

function coverageDate(value, field) {
  if (validCalendarDate(value)) return value;
  return moscowTimestamp(value, field).slice(0, 10);
}

function id(value, field, numeric = false) {
  if (typeof value !== 'string' && typeof value !== 'number') throw new Error(`WB 实时订单缺少有效 ${field}`);
  if (typeof value === 'number' && (!Number.isSafeInteger(value) || value <= 0)) throw new Error(`WB 实时订单 ${field} 超出有效整数范围`);
  const text = String(value).trim();
  if (!text || ['0', 'null', 'undefined', 'unknown'].includes(text.toLowerCase()) || /[\u0000-\u001f]/.test(text)
    || numeric && !/^[1-9]\d*$/.test(text)) throw new Error(`WB 实时订单 ${field} 无效`);
  return text;
}

function price(value) {
  if (value == null) return null;
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value.trim()))) throw new Error('WB 实时订单 sellerPrice 格式无效');
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) throw new Error('WB 实时订单 sellerPrice 必须是非负金额');
  return amount;
}

/** Install a separate, non-destructive current-order snapshot and its read view. */
export function installWbLiveOrders(db) {
  db.exec('SAVEPOINT install_wb_live_orders');
  try {
    const baseColumns = columns(db, 'orders');
    if (!baseColumns.length || !baseColumns.some(column => column.name === 'order_id') || !baseColumns.some(column => column.name === 'created_at')) {
      throw new Error('安装 WB 实时订单缓存需要 orders 表及其订单标识、日期字段');
    }
    db.exec(`CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v TEXT);
      CREATE TABLE IF NOT EXISTS wb_live_orders AS SELECT * FROM orders WHERE 0;
      CREATE TABLE IF NOT EXISTS wb_order_feed_history AS SELECT * FROM orders WHERE 0;`);
    for (const table of ['wb_live_orders', 'wb_order_feed_history']) {
      const names = new Set(columns(db, table).map(column => column.name));
      for (const column of baseColumns) {
        if (!names.has(column.name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${quote(column.name)} ${column.type || ''}`);
      }
    }
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_wb_live_order_id ON wb_live_orders(order_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_wb_feed_history_order_id ON wb_order_feed_history(order_id);`);
    const baseProjection = baseColumns.map(column => `o.${quote(column.name)}`).join(',');
    const liveProjection = baseColumns.map(column => `l.${quote(column.name)}`).join(',');
    const historyProjection = baseColumns.map(column => `h.${quote(column.name)}`).join(',');
    const historyColumns = baseColumns.map(column => quote(column.name)).join(',');
    db.exec(`INSERT OR IGNORE INTO wb_order_feed_history(${historyColumns}) SELECT ${historyColumns} FROM wb_live_orders`);
    const postingMatch = baseColumns.some(column => column.name === 'posting_number') ? ' OR l.order_id=o.posting_number' : '';
    db.exec(`DROP VIEW IF EXISTS erp_orders;
      CREATE VIEW erp_orders AS
      WITH live_window AS (
        SELECT json_extract(v,'$.dateFrom') date_from,json_extract(v,'$.dateTo') date_to
        FROM kv WHERE k='${WINDOW_KEY}' AND json_valid(v)
          AND length(json_extract(v,'$.dateFrom'))=10 AND length(json_extract(v,'$.dateTo'))=10
      )
      SELECT ${baseProjection} FROM orders o
      WHERE COALESCE(o.platform,'')<>'wb' OR NOT EXISTS(SELECT 1 FROM live_window)
        OR (NOT EXISTS(SELECT 1 FROM wb_live_orders l WHERE l.order_id=o.order_id${postingMatch})
          AND (o.created_at IS NULL OR substr(o.created_at,1,10)<(SELECT date_from FROM live_window)
            OR substr(o.created_at,1,10)>(SELECT date_to FROM live_window)))
      UNION ALL
      SELECT ${liveProjection} FROM wb_live_orders l WHERE EXISTS(SELECT 1 FROM live_window)
      UNION ALL
      SELECT ${historyProjection} FROM wb_order_feed_history h
      WHERE EXISTS(SELECT 1 FROM live_window)
        AND (substr(h.created_at,1,10)<(SELECT date_from FROM live_window)
          OR substr(h.created_at,1,10)>(SELECT date_to FROM live_window))
        AND NOT EXISTS(SELECT 1 FROM wb_live_orders l WHERE l.order_id=h.order_id)
        AND NOT EXISTS(SELECT 1 FROM orders o WHERE o.platform='wb' AND (o.order_id=h.order_id${baseColumns.some(column => column.name === 'posting_number') ? ' OR o.posting_number=h.order_id' : ''}));`);
    db.exec('RELEASE SAVEPOINT install_wb_live_orders');
  } catch (error) {
    db.exec('ROLLBACK TO SAVEPOINT install_wb_live_orders');
    db.exec('RELEASE SAVEPOINT install_wb_live_orders');
    throw error;
  }
}

/** Replace only after the caller has collected a complete, stable Order Feed snapshot. */
export function replaceWbLiveOrders(db, snapshot, at = new Date().toISOString()) {
  if (!snapshot || !Array.isArray(snapshot.rows)) throw new Error('WB 实时订单快照必须包含完整 rows 数组');
  const currency = typeof snapshot.currency === 'string' ? snapshot.currency.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error('WB 实时订单快照币种无效');
  const dateFrom = coverageDate(snapshot.dateFrom, 'dateFrom');
  const dateTo = coverageDate(snapshot.dateTo, 'dateTo');
  if (dateFrom > dateTo) throw new Error('WB 实时订单覆盖日期顺序无效');
  const snapshotTime = snapshot.snapshotTime == null || snapshot.snapshotTime === '' ? null : snapshot.snapshotTime;
  if (snapshotTime != null) moscowTimestamp(snapshotTime, 'snapshotTime');
  const recordedAt = moscowTimestamp(at, 'at');
  const baseColumns = columns(db, 'orders');
  const hasPostingNumber = baseColumns.some(column => column.name === 'posting_number');
  const orderBy = baseColumns.some(column => column.name === 'id') ? ' ORDER BY id' : '';
  const lookup = db.prepare(`SELECT * FROM orders WHERE platform='wb' AND (order_id=?${hasPostingNumber ? ' OR posting_number=?' : ''})${orderBy} LIMIT 1`);
  const seen = new Set();
  const mapped = snapshot.rows.map((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('WB 实时订单明细格式无效');
    const orderId = id(raw.srid, 'srid');
    if (seen.has(orderId)) throw new Error('WB 实时订单快照出现重复 srid，未覆盖原快照');
    seen.add(orderId);
    const nmId = id(raw.nmId, 'nmId', true);
    const chrtId = id(raw.chrtId, 'chrtId', true);
    const createdAt = moscowTimestamp(raw.createdAt, 'createdAt');
    const updatedAt = moscowTimestamp(raw.updatedAt, 'updatedAt');
    const state = STATES[raw.status];
    if (!state) throw new Error('WB 实时订单状态无效');
    if (raw.isMp != null && typeof raw.isMp !== 'boolean') throw new Error('WB 实时订单 isMp 必须是布尔值');
    const amount = price(raw.sellerPrice);
    const base = hasPostingNumber ? lookup.get(orderId, orderId) : lookup.get(orderId);
    let products = [];
    try { products = JSON.parse(base?.products_json || '[]'); } catch { /* Metadata is optional. */ }
    const product = Array.isArray(products) ? products.find(item => String(item.nmId ?? item.nm_id ?? '') === nmId) || products[0] || {} : {};
    const preserveStatus = base?.status && !NORMAL_STATES.has(String(base.status).toLowerCase())
      && !['cancel', 'return', 'returnDefective'].includes(raw.status);
    return {
      ...base, id: base?.id ?? -(index + 1), platform: 'wb', order_id: orderId, posting_number: orderId,
      status: preserveStatus ? base.status : state,
      fulfillment: raw.isMp == null ? base?.fulfillment ?? null : raw.isMp ? 'fbs' : 'fbo',
      warehouse: typeof raw.warehouseName === 'string' && raw.warehouseName ? raw.warehouseName : base?.warehouse ?? null,
      created_at: createdAt, updated_at: updatedAt,
      shipped_at: base?.shipped_at ?? null, delivered_at: base?.delivered_at ?? null,
      canceled_at: raw.status === 'cancel' ? updatedAt : null,
      price: amount, currency, source_amount: amount, source_currency: currency,
      reporting_amount: null, reporting_currency: null, rate_id: null, conversion_policy: 'wb_order_feed_seller_price',
      products_json: JSON.stringify([{ ...product, nmId, chrtId, price: amount, currency, quantity: 1,
        isCancel: raw.status === 'cancel' }]),
      raw_json: JSON.stringify(raw),
    };
  });
  const metadata = { dateFrom, dateTo, snapshotTime, currency, records: mapped.length, completedAt: new Date(recordedAt).toISOString() };
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wb_live_orders'").get()) installWbLiveOrders(db);
  const names = columns(db, 'wb_live_orders').map(column => column.name);
  const insert = db.prepare(`INSERT INTO wb_live_orders(${names.map(quote).join(',')}) VALUES(${names.map(() => '?').join(',')})`);
  const archive = db.prepare(`INSERT OR REPLACE INTO wb_order_feed_history(${names.map(quote).join(',')}) VALUES(${names.map(() => '?').join(',')})`);
  db.exec('SAVEPOINT replace_wb_live_orders');
  try {
    db.exec('DELETE FROM wb_live_orders');
    for (const row of mapped) {
      const values = names.map(name => row[name] ?? null);
      insert.run(...values);
      archive.run(...values);
    }
    db.prepare('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(WINDOW_KEY, JSON.stringify(metadata));
    db.exec('RELEASE SAVEPOINT replace_wb_live_orders');
    return metadata;
  } catch (error) {
    db.exec('ROLLBACK TO SAVEPOINT replace_wb_live_orders');
    db.exec('RELEASE SAVEPOINT replace_wb_live_orders');
    throw error;
  }
}
