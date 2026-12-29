import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { repairWbCache } from '../src/domain/wb-cache-repair.js';

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE kv(k TEXT PRIMARY KEY,v TEXT);
    CREATE TABLE orders(
      id INTEGER PRIMARY KEY, platform TEXT, order_id TEXT, posting_number TEXT, status TEXT,
      fulfillment TEXT, warehouse TEXT, created_at TEXT, shipped_at TEXT, delivered_at TEXT,
      canceled_at TEXT, price REAL, currency TEXT, source_amount REAL, source_currency TEXT,
      reporting_amount REAL, rate_id INTEGER, conversion_policy TEXT, products_json TEXT,
      raw_json TEXT, updated_at TEXT, UNIQUE(platform,order_id)
    );
    CREATE TABLE sales(
      id INTEGER PRIMARY KEY,platform TEXT,sale_id TEXT,order_id TEXT,source_order_id TEXT,
      source_posting_number TEXT,nm_id TEXT,sku TEXT,offer_id TEXT,name TEXT,brand TEXT,
      subject TEXT,size TEXT,price REAL,finished_price REAL,currency TEXT,source_amount REAL,
      source_currency TEXT,qty REAL,is_return INTEGER,is_cancel INTEGER,warehouse TEXT,
      date TEXT,reporting_amount REAL,rate_id INTEGER,conversion_policy TEXT,raw_json TEXT,
      updated_at TEXT,UNIQUE(platform,sale_id)
    );
  `);
  return db;
}

const raw = {
  srid: 'srid-1', odid: 101, nmId: 456, techSize: 'M', totalPrice: 2000,
  priceWithDisc: 1500, finishedPrice: 900, warehouseType: 'Склад WB',
  date: '2026-10-20T12:00:00', isCancel: false,
};
function order(db, platform, id, status, value = raw) {
  db.prepare(`INSERT INTO orders(platform,order_id,status,price,source_amount,raw_json,
    products_json,shipped_at) VALUES(?,?,?,?,?,?,?,?)`)
    .run(platform, id, status, 20, 20, typeof value === 'string' ? value : JSON.stringify(value), '[{"nmId":null}]', 'saved-shipping-time');
}
function sale(db, platform, id, value = { ...raw, saleID: 'R1' }) {
  db.prepare(`INSERT INTO sales(platform,sale_id,order_id,source_order_id,price,finished_price,
    source_amount,is_return,is_cancel,raw_json) VALUES(?,?,?,?,?,?,?,?,?,?)`)
    .run(platform, id, '101', 'preserved-legacy-source', 20, 20, 20, 0, 0, typeof value === 'string' ? value : JSON.stringify(value));
}

test('cached WB records are repaired in place and Ozon records remain byte-for-byte unchanged', () => {
  const db = database();
  try {
    order(db, 'wb', '101', 'new');
    sale(db, 'wb', 'legacy-sale-id');
    order(db, 'ozon', 'ozon-order', 'new');
    sale(db, 'ozon', 'ozon-sale');
    const ozonOrder = db.prepare("SELECT * FROM orders WHERE platform='ozon'").get();
    const ozonSale = db.prepare("SELECT * FROM sales WHERE platform='ozon'").get();
    const originalRaw = db.prepare("SELECT raw_json FROM orders WHERE platform='wb'").get().raw_json;
    const result = repairWbCache(db);
    assert.equal(result.applied, true);
    assert.equal(result.orders, 1);
    assert.equal(result.sales, 1);
    assert.equal(result.skipped, 0);
    const fixedOrder = db.prepare("SELECT * FROM orders WHERE platform='wb'").get();
    assert.equal(fixedOrder.order_id, '101');
    assert.equal(fixedOrder.price, 1500);
    assert.equal(fixedOrder.source_amount, 1500);
    assert.equal(fixedOrder.fulfillment, 'fbo');
    assert.equal(fixedOrder.shipped_at, 'saved-shipping-time');
    assert.equal(JSON.parse(fixedOrder.products_json)[0].nmId, '456');
    assert.equal(fixedOrder.raw_json, originalRaw);
    const fixedSale = db.prepare("SELECT * FROM sales WHERE platform='wb'").get();
    assert.equal(fixedSale.sale_id, 'legacy-sale-id');
    assert.equal(fixedSale.order_id, '101');
    assert.equal(fixedSale.nm_id, '456');
    assert.equal(fixedSale.size, 'M');
    assert.equal(fixedSale.source_amount, 900);
    assert.equal(fixedSale.price, 1500);
    assert.equal(fixedSale.is_return, 1);
    assert.equal(fixedSale.is_cancel, 0);
    assert.equal(fixedSale.source_order_id, '101');
    assert.deepEqual(db.prepare("SELECT * FROM orders WHERE platform='ozon'").get(), ozonOrder);
    assert.deepEqual(db.prepare("SELECT * FROM sales WHERE platform='ozon'").get(), ozonSale);
    assert.equal(db.prepare('SELECT COUNT(*) count FROM orders').get().count, 2);
    assert.equal(db.prepare('SELECT COUNT(*) count FROM sales').get().count, 2);
  } finally { db.close(); }
});

test('manual order statuses and legacy source identifiers survive repair; repeat calls are no-ops', () => {
  const db = database();
  try {
    order(db, 'wb', 'manual-order', 'packed');
    sale(db, 'wb', 'S1', { ...raw, odid: undefined, saleID: 'S1' });
    repairWbCache(db);
    assert.equal(db.prepare('SELECT status FROM orders').get().status, 'packed');
    assert.equal(db.prepare('SELECT source_order_id FROM sales').get().source_order_id, 'preserved-legacy-source');
    db.prepare("UPDATE orders SET source_amount=777 WHERE platform='wb'").run();
    const again = repairWbCache(db);
    assert.equal(again.applied, false);
    assert.equal(again.orders, 0);
    assert.equal(again.sales, 0);
    assert.equal(db.prepare('SELECT source_amount FROM orders').get().source_amount, 777);
    assert.equal(db.prepare('SELECT COUNT(*) count FROM kv').get().count, 1);
  } finally { db.close(); }
});

test('raw cancellation corrects normal status and uses cancellation date without overwriting manual status', () => {
  const db = database();
  try {
    const cancelled = { ...raw, isCancel: true, cancelDate: '2026-10-21T08:00:00' };
    order(db, 'wb', '101', 'new', cancelled);
    order(db, 'wb', 'manual', 'reviewed', { ...cancelled, srid: 'manual-srid' });
    repairWbCache(db);
    const rows = db.prepare('SELECT order_id,status,canceled_at FROM orders ORDER BY id').all();
    assert.equal(rows[0].status, 'cancelled');
    assert.equal(rows[0].canceled_at, cancelled.cancelDate);
    assert.equal(rows[1].status, 'reviewed');
    assert.equal(rows[1].canceled_at, cancelled.cancelDate);
  } finally { db.close(); }
});

test('invalid cached JSON and missing identifiers are skipped and recorded as incomplete', () => {
  const db = database();
  try {
    order(db, 'wb', 'valid', 'new');
    order(db, 'wb', 'bad-json', 'new', '{broken');
    order(db, 'wb', 'missing-id', 'new', { nmId: 1 });
    sale(db, 'wb', 'bad-sale', { finishedPrice: 2 });
    const result = repairWbCache(db);
    assert.equal(result.orders, 1);
    assert.equal(result.skippedOrders, 2);
    assert.equal(result.skippedSales, 1);
    assert.equal(result.skipped, 3);
    assert.equal(result.incomplete, true);
    const metadata = JSON.parse(db.prepare("SELECT v FROM kv WHERE k='wb_records_mapping_v2'").get().v);
    assert.equal(metadata.skipped, 3);
    assert.equal(metadata.incomplete, true);
    assert.equal(db.prepare("SELECT price FROM orders WHERE order_id='bad-json'").get().price, 20);
  } finally { db.close(); }
});

test('database write failures roll back every repaired record and the migration marker', () => {
  const db = database();
  try {
    order(db, 'wb', '101', 'new');
    sale(db, 'wb', 'S1', { ...raw, saleID: 'S1' });
    db.exec("CREATE TRIGGER fail_sale BEFORE UPDATE ON sales BEGIN SELECT RAISE(ABORT, 'test rollback'); END;");
    assert.throws(() => repairWbCache(db), /test rollback/);
    assert.equal(db.prepare('SELECT price FROM orders').get().price, 20);
    assert.equal(db.prepare('SELECT COUNT(*) count FROM kv').get().count, 0);
    db.exec('DROP TRIGGER fail_sale');
    assert.equal(repairWbCache(db).applied, true);
  } finally { db.close(); }
});
