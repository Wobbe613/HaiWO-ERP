import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { orderStatusFilter } from '../src/domain/order-status.js';

test('status choices group aliases without treating cancellation as refusal or return', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE orders(platform TEXT,status TEXT)');
    const insert = db.prepare('INSERT INTO orders VALUES(?,?)');
    for (const status of ['new','created','sold','buyout','cancelled','canceled','refused','rejected','returned','returnDefective']) insert.run('wb',status);
    insert.run('ozon','delivered'); insert.run('ozon','delivering');
    const query = (status,platform='wb') => {
      const filter = orderStatusFilter(status);
      return db.prepare(`SELECT status FROM orders WHERE platform=? AND ${filter.sql} ORDER BY status`).all(platform,...filter.params).map(row=>row.status);
    };
    assert.deepEqual(query('new'), ['created','new']);
    assert.deepEqual(query('sold'), ['buyout','sold']);
    assert.deepEqual(query('cancelled'), ['canceled','cancelled']);
    assert.deepEqual(query('refused'), ['refused','rejected']);
    assert.deepEqual(query('returned'), ['returnDefective','returned']);
    assert.deepEqual(query('sold','ozon'), ['delivered']);
    assert.deepEqual(query('delivering','ozon'), ['delivering']);
    assert.deepEqual(query("' OR 1=1 --"), []);
  } finally { db.close(); }
});
