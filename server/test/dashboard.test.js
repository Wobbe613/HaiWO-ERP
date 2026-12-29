import { moscowDateSql } from '../src/domain/moscow.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardRange, completeTotal, clubEstimateSql, orderedUnitsSql, dashboardOrderCountsSql } from '../src/domain/dashboard.js';
import { DatabaseSync } from 'node:sqlite';

const now = new Date('2026-10-21T10:00:00Z');

test('fulfillment counts preserve platform/date boundaries, distinct orders and unknown models', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE orders(platform TEXT, order_id TEXT, fulfillment TEXT, date TEXT)');
    const insert = db.prepare('INSERT INTO orders VALUES(?,?,?,?)');
    for (const row of [
      ['wb','w1','fbo','2026-11-05'], ['wb','w1','fbo','2026-11-05'],
      ['wb','w2',' FBS ','2026-11-05'], ['wb','w3','FBW','2026-11-06'],
      ['wb','w4',null,'2026-11-06'], ['wb','old','fbs','2026-11-04'],
      ['ozon','o1','fbo','2026-11-05'], ['ozon','o2','fbs','2026-11-06'],
      ['ozon','o3','rfbs','2026-11-06'],
    ]) insert.run(...row);
    const rows = db.prepare(`SELECT platform, ${dashboardOrderCountsSql()} FROM orders WHERE date BETWEEN ? AND ? GROUP BY platform`).all('2026-11-05','2026-11-06');
    assert.deepEqual(rows.map(row => ({...row})), [
      {platform:'ozon', order_count:3, order_fbo_count:1, order_fbs_count:1, order_other_count:1},
      {platform:'wb', order_count:4, order_fbo_count:2, order_fbs_count:1, order_other_count:1},
    ]);
    for (const row of rows) assert.equal(row.order_count, row.order_fbo_count + row.order_fbs_count + row.order_other_count);
    assert.equal(db.prepare(`SELECT ${dashboardOrderCountsSql()} FROM orders WHERE platform='wb' AND date='2026-11-06'`).get().order_count,2);
  } finally { db.close(); }
});

test('WB Club comparison matches 8169 -> 7760.55 without discounting Statistics or Ozon again',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    db.exec('CREATE TABLE orders(platform TEXT,conversion_policy TEXT,source_amount REAL)');
    const insert=db.prepare('INSERT INTO orders VALUES(?,?,?)');
    for(const amount of [2879,2645,2645])insert.run('wb','wb_order_feed_seller_price',amount);
    const query=()=>db.prepare(`SELECT ROUND(SUM(${clubEstimateSql()}),2) amount FROM orders`).get().amount;
    assert.equal(query(),7760.55);
    insert.run('wb',null,2512.75);insert.run('ozon','wb_order_feed_seller_price',1000);
    assert.equal(query(),11273.3);
    insert.run('wb','wb_order_feed_seller_price',null);
    assert.equal(db.prepare(`SELECT ${clubEstimateSql()} amount FROM orders WHERE source_amount IS NULL`).get().amount,null);
    assert.equal(db.prepare('SELECT SUM(source_amount) amount FROM orders WHERE conversion_policy IS NOT NULL AND platform=\'wb\'').get().amount,8169);
  }finally{db.close();}
});
test('default range includes fourteen calendar days through today', () => {
  assert.deepEqual(dashboardRange({}, now), { start: '2026-10-08', end: '2026-10-21', days: 14 });
});
test('custom dates include both endpoints, including a leap day', () => {
  assert.equal(dashboardRange({ start: '2024-02-28', end: '2024-03-01' }, now).days, 3);
  assert.equal(dashboardRange({ start: '2026-10-21', end: '2026-10-21' }, now).days, 1);
});
test('invalid, reversed, future and excessively long date ranges fail', () => {
  for (const query of [
    { start: '2026-02-30', end: '2026-03-01' }, { end: 'garbage' }, { end: ['2026-10-21'] },
    { start: '2026-10-21', end: '2026-10-20' }, { end: '2026-10-22' },
    { start: '2026-01-01', end: '2026-10-21' },
  ]) assert.throws(() => dashboardRange(query, now));
});
test('missing conversions and absent records never produce a misleading subtotal', () => {
  assert.equal(completeTotal([]), null);
  assert.equal(completeTotal([100, null]), null);
  assert.equal(completeTotal([NaN]), null);
  assert.equal(completeTotal([0]), 0);
  assert.equal(completeTotal([100, 25.5]), 125.5);
});

test('Moscow midnight rolls over at 21:00 UTC and unzoned WB records are already local', () => {
  assert.equal(dashboardRange({}, new Date('2026-12-07T21:00:00Z')).end, '2026-12-08');
  const db = new DatabaseSync(':memory:');
  try {
    const day = db.prepare(`SELECT ${moscowDateSql('stamp')} day FROM (SELECT ? stamp)`);
    assert.equal(day.get('2026-12-07T20:59:59Z').day, '2026-12-07');
    assert.equal(day.get('2026-12-07T21:00:00Z').day, '2026-12-08');
    assert.equal(day.get('2026-12-07T23:59:59').day, '2026-12-07');
    assert.equal(day.get('2026-12-08T00:00:00+03:00').day, '2026-12-08');
    db.exec("CREATE TABLE orders(platform,products_json)");
    const add = db.prepare('INSERT INTO orders VALUES(?,?)');
    add.run('ozon', JSON.stringify([{quantity:2}, {quantity:3}]));
    add.run('wb', '[]');
    assert.equal(db.prepare(`SELECT ${orderedUnitsSql} units FROM orders`).get().units, 6);
  } finally { db.close(); }
});
