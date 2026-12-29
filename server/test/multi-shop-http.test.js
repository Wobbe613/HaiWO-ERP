import {randomBytes} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';

async function unusedPort() {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  socket.close();
  await once(socket, 'close');
  return port;
}

test('offline ERP isolates shop workers and reconciles shared local inventory after restart', {
  skip: process.platform === 'win32' && process.env.TEST_WINDOWS_DPAPI !== '1',
  timeout: 60000,
}, async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'haiwo-http-test-'));
  const key = path.join(dir, 'shop.key');
  writeFileSync(key, randomBytes(32));
  const cloud = process.platform === 'win32' ? {} : {
    CODESPACES: 'true', CODESPACE_NAME: 'test-box', HAIWO_KEY_FILE: key,
  };
  const secrets = ['synthetic-wb-token-alpha', 'synthetic-wb-token-beta'];
  let child, url, output = '';
  function noCredentials(value) {
    assert.ok(secrets.every(s => !value.includes(s)), 'test credential leaked');
  }
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const ended = once(child, 'exit');
    child.kill();
    await ended;
  }
  t.after(async () => {
    await stop();
    assert.equal(path.dirname(dir), path.resolve(tmpdir()));
    assert.match(path.basename(dir), /^haiwo-http-test-[\w-]+$/);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    noCredentials(output);
  });
  async function request(endpoint, { method = 'GET', body, shop, status = 200 } = {}) {
    const response = await fetch(url + endpoint, {
      method, headers: { 'Content-Type': 'application/json', ...(shop ? { 'X-ERP-Shop': shop } : {}) },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(5000), redirect: 'error',
    });
    const text = await response.text();
    noCredentials(text);
    assert.equal(response.status, status, method + ' ' + endpoint + ' returned ' + response.status);
    return JSON.parse(text);
  }
  async function until(check, reason) {
    for (let i = 0; i < 150; i++) {
      assert.equal(child.exitCode, null, 'ERP exited unexpectedly');
      if (await check()) return;
      await delay(70);
    }
    assert.fail(reason);
  }
  async function start() {
    const port = await unusedPort();
    url = 'http://127.0.0.1:' + port + '/api';
    child = spawn(process.execPath, ['src/index.js'], {
      cwd: new URL('../', import.meta.url), windowsHide: true,
      env: { ...process.env, ...cloud, PORT: String(port), ERP_DATA_DIR: dir, ERP_OFFLINE: '1',
        WB_TOKEN: '', OZON_CLIENT_ID: '', OZON_API_KEY: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
    await until(async () => {
      if (!existsSync(path.join(dir, 'local-inventory.db'))) return false;
      try { return (await request('/health')).ok; }
      catch (e) { if (e.cause?.code !== 'ECONNREFUSED') throw e; }
    }, 'ERP health timeout');
  }
  await start();
  const defaults = (await request('/shops')).shops;
  assert.deepEqual(defaults.map(s => s.id), ['wb', 'ozon']);
  assert.ok(defaults.every(s => s.legacy && !s.configured));
  const add = (name, token, status = 200) => request('/shops', {
    method: 'POST', body: { platform: 'wb', name, token }, status,
  });
  const a = (await add('测试甲', secrets[0])).id;
  const b = (await add('测试乙', secrets[1])).id;
  assert.notEqual(a, b);
  await add('重复密钥', secrets[0], 409);
  async function ready() {
    await until(async () => {
      const shops = (await request('/shops')).shops;
      assert.equal(shops.length, 4);
      return [a, b].every(id => shops.some(s => s.id === id && s.ready && s.enabled && !s.issue));
    }, 'shop workers not ready');
  }
  await ready();
  const settings = '/settings?platform=wb';
  const read = async shop => (await request(settings, { shop })).stock_threshold;
  const set = (shop, n) => request(settings, { method: 'PUT', shop, body: { stock_threshold: n } });
  const legacy = await read('wb');
  await set(a, 13);
  await set(b, 47);
  assert.deepEqual(await Promise.all([read(a), read(b), read('wb')]), [13, 47, legacy]);
  await request('/settings?platform=ozon', { shop: a, status: 409 });
  await request(settings, { shop: 'missing', status: 404 });
  const sync = await request('/sync?platform=wb', { shop: a });
  assert.equal(sync.creds.wb.hasToken, true);
  assert.ok(sync.jobs.some(j => j.name === 'wb:orders'));
  assert.ok(sync.jobs.some(j => j.name==='wb:stocks' && j.intervalMinutes===1));
  assert.ok(sync.jobs.every(j=>!j.lastRunAt && j.name!=='ozon:stocks'));
  const enable = enabled => request('/shops/' + a, { method: 'PATCH', body: { enabled } });
  await enable(false);
  await request(settings, { shop: a, status: 409 });
  assert.equal(await read(b), 47);
  await enable(true);
  await ready();
  assert.equal(await read(a), 13);

  const links = [a, b].map(shopId => ({ shopId, sku: '781' }));
  const body = { sku: 'local-1', name: '共享实物', onHand: 20, auto: true, links };
  const item = await request('/inventory', { method: 'POST', body });
  assert.deepEqual(item.links, links);
  await request('/inventory', { method: 'POST', body: { ...body, sku: 'local-2' }, status: 409 });
  const move = { type: 'in', quantity: 3, revision: item.revision };
  const moves = '/inventory/' + item.id + '/moves';
  const moved = await request(moves, { method: 'POST', body: move });
  assert.equal(moved.available, 23);
  await request(moves, { method: 'POST', body: move, status: 409 });
  await stop();

  noCredentials(readFileSync(path.join(dir, 'local-inventory.db')).toString('latin1'));
  // Simulate the same order number and variant on two stores while offline.
  for (const [id, quantity] of [[a, 2], [b, 4]]) {
    assert.match(id, /^[a-f0-9-]{36}$/);
    const file = path.join(dir, 'shops', id, 'erp.db');
    assert.ok(existsSync(file));
    const db = new DatabaseSync(file);
    try {
      const at = new Date().toISOString();
      db.prepare("INSERT INTO orders(platform,order_id,status,fulfillment,warehouse,created_at,updated_at,products_json) VALUES('wb','order-1','new','fbs','默认海外仓',?,?,?)")
        .run(at, at, JSON.stringify([{ chrtId: 781, quantity }]));
    } finally { db.close(); }
  }
  await start();
  await ready();
  assert.deepEqual(await Promise.all([read(a), read(b)]), [13, 47]);
  const snapshot=await request('/inventory');
  assert.equal(snapshot.rows[0].reserved,0);
  assert.equal(snapshot.pending.length,2);
  const approve={method:'POST',body:{lines:snapshot.pending}};
  await request('/inventory/approve',approve);
  await request('/inventory/approve',{...approve,status:409});
  const { rows } = await request('/inventory');
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].onHand, rows[0].reserved, rows[0].available], [23, 6, 17]);
  assert.deepEqual(rows[0].links, links);
  const history = (await request('/inventory/' + item.id + '/history')).rows;
  assert.equal(history.filter(r => r.type === 'reserve').length, 2);
  await request('/shops/' + a, {method:'PATCH', body:{enabled:false}, status:409});
  await stop();
  const cancelDB = new DatabaseSync(path.join(dir,'shops',a,'erp.db'));
  cancelDB.prepare("UPDATE orders SET status='cancelled', updated_at=? WHERE order_id='order-1'").run(new Date().toISOString());
  cancelDB.close();
  await start();
  await ready();
  const [after] = (await request('/inventory')).rows;
  assert.deepEqual([after.onHand, after.reserved, after.available],[23,4,19]);
});
