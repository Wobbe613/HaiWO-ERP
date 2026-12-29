import { moscowDay, moscowDateSql } from '../src/domain/moscow.js';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync(new URL('../data/erp.db', import.meta.url), { readOnly: true });
const end = moscowDay(new Date().toISOString());
const start = new Date(Date.parse(end)-13*86400000).toISOString().slice(0,10);
try {
  for (const platform of ['wb','ozon']) {
    const response = await fetch(`http://127.0.0.1:3100/api/dashboard?platform=${platform}&start=${start}&end=${end}`, {signal:AbortSignal.timeout(10000)});
    assert.equal(response.status,200);
    const dashboard = await response.json();
    const totals = {total:0,fbo:0,fbs:0,other:0};
    for (const row of dashboard.trend) {
      assert.ok(Object.keys(row).every(key=>key==='date'||key.startsWith(platform+'_')), 'workspace isolation');
      const expected = db.prepare(`SELECT order_id,fulfillment FROM erp_orders WHERE platform=? AND ${moscowDateSql('created_at')}=?`).all(platform,row.date);
      const models = {fbo:new Set(),fbs:new Set(),other:new Set()};
      for (const order of expected) {
        const code = String(order.fulfillment ?? '').trim().toLowerCase();
        const model = code==='fbo'||(platform==='wb'&&code==='fbw')?'fbo':code==='fbs'?'fbs':'other';
        models[model].add(order.order_id);
      }
      assert.equal(row[platform+'_order_count'],new Set(expected.map(order=>order.order_id)).size);
      for (const model of ['fbo','fbs','other']) {
        assert.equal(row[`${platform}_order_${model}_count`],models[model].size,`${platform} ${row.date} ${model}`);
        totals[model]+=models[model].size;
      }
      assert.equal(row[platform+'_order_count'],models.fbo.size+models.fbs.size+models.other.size);
      totals.total+=row[platform+'_order_count'];
    }
    console.log(JSON.stringify({platform,start,end,...totals}));
  }
} finally { db.close(); }
