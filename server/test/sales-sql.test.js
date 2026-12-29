import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { saleRevenueSql } from '../src/domain/sales-sql.js';

test('a missing WB buyer-paid amount cannot silently fall back to the merchant list price', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE sales(platform TEXT, source_amount REAL, finished_price REAL, price REAL, qty INTEGER, is_cancel INTEGER, is_return INTEGER);
      INSERT INTO sales VALUES('wb',100,100,150,1,0,0),('wb',NULL,NULL,200,1,0,0)`);
    assert.equal(db.prepare(`SELECT ${saleRevenueSql()} AS revenue FROM sales`).get().revenue, null);
    db.exec('UPDATE sales SET source_amount=0 WHERE source_amount IS NULL');
    assert.equal(db.prepare(`SELECT ${saleRevenueSql('s')} AS revenue FROM sales s`).get().revenue, 100);
    db.exec('UPDATE sales SET is_return=1 WHERE source_amount=100');
    assert.equal(db.prepare(`SELECT ${saleRevenueSql()} AS revenue FROM sales`).get().revenue, 0);
  } finally { db.close(); }
});
