import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { installWbLiveOrders, replaceWbLiveOrders } from '../src/domain/wb-live-orders.js';

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE kv(k TEXT PRIMARY KEY,v TEXT);
    CREATE TABLE orders(id INTEGER PRIMARY KEY,platform TEXT,order_id TEXT,posting_number TEXT,status TEXT,
      fulfillment TEXT,warehouse TEXT,created_at TEXT,shipped_at TEXT,delivered_at TEXT,canceled_at TEXT,
      price REAL,currency TEXT,source_amount REAL,source_currency TEXT,reporting_amount REAL,
      reporting_currency TEXT,rate_id INTEGER,conversion_policy TEXT,products_json TEXT,raw_json TEXT,updated_at TEXT,
      UNIQUE(platform,order_id));`);
  installWbLiveOrders(db);
  return db;
}
const raw = (index, overrides = {}) => ({ srid: `live-${index}`, nmId: 100, chrtId: 200,
  createdAt: '2026-10-20T15:00:00+03:00', updatedAt: '2026-10-21T16:00:00+03:00',
  status: 'created', warehouseName: 'seller warehouse', isMp: true, sellerPrice: 100, ...overrides });
const snapshot = rows => ({ rows, currency: 'RUB', dateFrom: '2026-09-22', dateTo: '2026-10-22', snapshotTime: '2026-10-22T06:00:00Z' });
const at = '2026-10-22T07:00:00Z';
function insert(db, platform, orderId, date, amount = 50, extras = {}) {
  db.prepare(`INSERT INTO orders(platform,order_id,posting_number,created_at,status,price,source_amount,currency,source_currency,products_json,shipped_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(platform, orderId, extras.posting_number || orderId, date, extras.status || 'new', amount, amount, 'RUB', 'RUB', JSON.stringify([{ nmId: '100', name: 'retained product', sku: 'sku-1', brand: 'retained brand' }]), extras.shipped_at || null);
}

test('44-row live snapshot supersedes 42 cached WB orders, without touching the base table or Ozon', () => {
  const db = database();
  try {
    for (let index = 0; index < 42; index++) insert(db, 'wb', `live-${index}`, '2026-10-20T12:00:00', 50);
    insert(db, 'wb', 'old-wb', '2026-08-01T12:00:00', 9);
    insert(db, 'ozon', 'ozon-1', '2026-10-20T12:00:00Z', 500);
    const before = db.prepare('SELECT * FROM orders ORDER BY id').all();
    const result = replaceWbLiveOrders(db, snapshot(Array.from({ length: 44 }, (_, i) => raw(i))), at);
    assert.equal(result.records, 44);
    assert.equal(db.prepare("SELECT COUNT(*) count FROM erp_orders WHERE platform='wb' AND substr(created_at,1,10) BETWEEN '2026-10-16' AND '2026-10-22'").get().count, 44);
    assert.equal(db.prepare("SELECT SUM(source_amount) amount FROM erp_orders WHERE platform='wb' AND substr(created_at,1,10) BETWEEN '2026-10-16' AND '2026-10-22'").get().amount, 4400);
    assert.equal(db.prepare("SELECT COUNT(*) count FROM erp_orders WHERE order_id='old-wb'").get().count, 1);
    assert.equal(db.prepare("SELECT source_amount FROM erp_orders WHERE platform='ozon'").get().source_amount, 500);
    assert.deepEqual(db.prepare('SELECT * FROM orders ORDER BY id').all(), before);
    const mapped = db.prepare("SELECT * FROM wb_live_orders WHERE order_id='live-0'").get();
    assert.equal(JSON.parse(mapped.products_json)[0].name, 'retained product');
    assert.equal(JSON.parse(mapped.products_json)[0].quantity, 1);
    assert.deepEqual(JSON.parse(mapped.raw_json), raw(0));
  } finally { db.close(); }
});

test('Moscow day conversion handles UTC midnight, preserves zero and missing price, and maps status', () => {
  const db = database();
  try {
    insert(db, 'wb', 'live-0', '2026-10-20', 50, { status: 'packing-manually', shipped_at: '2026-10-21T10:00:00Z' });
    replaceWbLiveOrders(db, snapshot([
      raw(0, { createdAt: '2026-10-15T22:30:00Z', sellerPrice: 0 }),
      raw(1, { sellerPrice: null, status: 'buyout', isMp: false }),
      raw(2, { status: 'cancel' }), raw(3, { status: 'returnDefective' }),
    ]), at);
    const rows = db.prepare('SELECT * FROM wb_live_orders ORDER BY order_id').all();
    assert.equal(rows[0].created_at, '2026-10-16T01:30:00.000+03:00');
    assert.equal(rows[0].status, 'packing-manually');
    assert.equal(rows[0].source_amount, 0);
    assert.equal(rows[0].shipped_at, '2026-10-21T10:00:00Z');
    assert.equal(rows[1].source_amount, null);
    assert.equal(rows[1].status, 'sold');
    assert.equal(rows[1].fulfillment, 'fbo');
    assert.equal(rows[2].status, 'cancelled');
    assert.equal(rows[2].canceled_at, rows[2].updated_at);
    assert.equal(rows[3].status, 'returned');
  } finally { db.close(); }
});

test('replacing a complete snapshot is idempotent and removes stale live rows without restoring covered base rows', () => {
  const db = database();
  try {
    insert(db, 'wb', 'covered-old', '2026-10-18T12:00:00', 90);
    replaceWbLiveOrders(db, snapshot([raw(0), raw(1)]), at);
    replaceWbLiveOrders(db, snapshot([raw(0), raw(1)]), at);
    assert.equal(db.prepare('SELECT COUNT(*) count FROM wb_live_orders').get().count, 2);
    replaceWbLiveOrders(db, snapshot([raw(1)]), at);
    assert.deepEqual(db.prepare("SELECT order_id FROM erp_orders WHERE platform='wb'").all().map(r => r.order_id), ['live-1']);
    assert.equal(db.prepare('SELECT COUNT(*) count FROM orders').get().count, 1);
  } finally { db.close(); }
});

test('status-window rows older than the coverage never duplicate their base order', () => {
  const db = database();
  try {
    insert(db, 'wb', 'live-0', '2026-08-01T12:00:00', 50);
    replaceWbLiveOrders(db, snapshot([raw(0, { createdAt: '2026-08-01T12:00:00+03:00' })]), at);
    assert.equal(db.prepare("SELECT COUNT(*) count FROM erp_orders WHERE order_id='live-0'").get().count, 1);
  } finally { db.close(); }
});

test('invalid identifiers, dates, amounts and duplicate rows leave the complete previous snapshot intact', () => {
  const db = database();
  try {
    replaceWbLiveOrders(db, snapshot([raw(0)]), at);
    const before = db.prepare('SELECT * FROM wb_live_orders').all();
    const metadata = db.prepare("SELECT v FROM kv WHERE k='wb_live_orders_window'").get().v;
    for (const rows of [
      [raw(1, { srid: '' })], [raw(1, { nmId: 0 })], [raw(1, { chrtId: 9007199254740992 })],
      [raw(1, { createdAt: '2026-02-30T12:00:00Z' })], [raw(1, { sellerPrice: 'bad' })],
      [raw(1, { sellerPrice: -1 })], [raw(1, { status: 'unknown' })], [raw(1), raw(1)],
    ]) assert.throws(() => replaceWbLiveOrders(db, snapshot(rows), at));
    assert.deepEqual(db.prepare('SELECT * FROM wb_live_orders').all(), before);
    assert.equal(db.prepare("SELECT v FROM kv WHERE k='wb_live_orders_window'").get().v, metadata);
  } finally { db.close(); }
});

test('database failures roll back snapshot deletion, writes and coverage metadata', () => {
  const db = database();
  try {
    replaceWbLiveOrders(db, snapshot([raw(0)]), at);
    db.exec("CREATE TRIGGER reject_live_snapshot BEFORE INSERT ON wb_live_orders WHEN NEW.order_id='live-2' BEGIN SELECT RAISE(ABORT,'test write failure'); END");
    const before = db.prepare('SELECT * FROM wb_live_orders').all();
    const metadata = db.prepare("SELECT v FROM kv WHERE k='wb_live_orders_window'").get().v;
    assert.throws(() => replaceWbLiveOrders(db, snapshot([raw(1), raw(2)]), '2026-10-22T08:00:00Z'));
    assert.deepEqual(db.prepare('SELECT * FROM wb_live_orders').all(), before);
    assert.equal(db.prepare("SELECT v FROM kv WHERE k='wb_live_orders_window'").get().v, metadata);
  } finally { db.close(); }
});

test('the installer supports a minimal orders schema and preserves base orders before a complete snapshot exists', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec("CREATE TABLE orders(id INTEGER PRIMARY KEY,platform TEXT,order_id TEXT,created_at TEXT,price REAL); INSERT INTO orders(platform,order_id,created_at,price) VALUES('wb','base','2026-10-20',5)");
    installWbLiveOrders(db);
    installWbLiveOrders(db);
    assert.equal(db.prepare('SELECT COUNT(*) count FROM erp_orders').get().count, 1);
    replaceWbLiveOrders(db, snapshot([raw(1)]), at);
    assert.equal(db.prepare('SELECT order_id FROM erp_orders').get().order_id, 'live-1');
    assert.equal(db.prepare('SELECT order_id FROM orders').get().order_id, 'base');
  } finally { db.close(); }
});

test('a missing or malformed coverage marker leaves the original cache authoritative', () => {
  const db = database();
  try {
    insert(db, 'wb', 'original', '2026-10-18T12:00:00', 9);
    replaceWbLiveOrders(db, snapshot([raw(1)]), at);
    db.prepare("UPDATE kv SET v='invalid-json' WHERE k='wb_live_orders_window'").run();
    assert.deepEqual(db.prepare('SELECT order_id FROM erp_orders').all().map(row => row.order_id), ['original']);
    db.prepare("DELETE FROM kv WHERE k='wb_live_orders_window'").run();
    assert.deepEqual(db.prepare('SELECT order_id FROM erp_orders').all().map(row => row.order_id), ['original']);
  } finally { db.close(); }
});

test('a complete single-page report may lack snapshotTime without inventing a provider timestamp', () => {
  const db = database();
  try {
    for (const snapshotTime of ['', null, undefined]) {
      const result = replaceWbLiveOrders(db, { ...snapshot([raw(1)]), snapshotTime }, at);
      assert.equal(result.snapshotTime, null);
      assert.equal(result.completedAt, at.replace('Z', '.000Z'));
      assert.equal(JSON.parse(db.prepare("SELECT v FROM kv WHERE k='wb_live_orders_window'").get().v).snapshotTime, null);
      assert.equal(db.prepare('SELECT COUNT(*) count FROM erp_orders').get().count, 1);
    }
    assert.throws(() => replaceWbLiveOrders(db, { ...snapshot([raw(2)]), snapshotTime: 'invalid' }, at));
    assert.equal(db.prepare('SELECT order_id FROM wb_live_orders').get().order_id, 'live-1');
  } finally { db.close(); }
});

test('orders known only to the new feed survive its rolling history window without duplicating statistics', () => {
  const db = database();
  try {
    replaceWbLiveOrders(db, snapshot([raw(1), raw(2)]), at);
    insert(db, 'wb', 'live-2', '2026-10-20T15:00:00', 95);
    replaceWbLiveOrders(db, { ...snapshot([]), dateFrom: '2026-10-23', dateTo: '2026-11-22', snapshotTime: null }, '2026-11-22T07:00:00Z');
    const rows = db.prepare('SELECT order_id,source_amount FROM erp_orders ORDER BY order_id').all();
    assert.deepEqual(rows.map(row => [row.order_id, row.source_amount]), [['live-1', 100], ['live-2', 95]]);
    assert.equal(db.prepare('SELECT COUNT(*) count FROM wb_order_feed_history').get().count, 2);
  } finally { db.close(); }
});
