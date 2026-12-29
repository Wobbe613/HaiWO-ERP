import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createRegistry } from '../src/shop-registry.js';

const fake = {
  seal: text => Buffer.from(text).toString('base64'),
  unseal: blob => Buffer.from(blob, 'base64').toString(),
};
const jwt = (sid, version = 1) => 'e30.' + Buffer.from(JSON.stringify({ sid, version })).toString('base64url') + '.payload';
function open(t, config = {}, codec = fake) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return { db, shops: createRegistry(db, config, codec) };
}
function rejected(fn, status) {
  assert.throws(fn, error => error.status === status && /[\u4e00-\u9fff]/.test(error.message));
}

test('legacy shops read existing configuration, expose only metadata and persist renamed titles', t => {
  const config = { wb: { token: 'old-wb-token' }, ozon: { clientId: '321', apiKey: 'old-ozon-key' } };
  const { shops, db } = open(t, config);
  assert.deepEqual(shops.list().map(row => row.id), ['wb', 'ozon']);
  assert.deepEqual(shops.credentials('wb'), config.wb);
  assert.deepEqual(shops.credentials('ozon'), config.ozon);
  for (const row of shops.list()) {
    assert.equal(row.legacy && row.enabled && row.configured, true);
    assert.deepEqual(Object.keys(row).sort(), ['clientId', 'configured', 'enabled', 'id', 'legacy', 'name', 'platform']);
  }
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM local_shop_registry').all()), /old-/);
  shops.update('ozon', { enabled: false });
  rejected(()=>shops.credentials('ozon'),409);
  assert.equal(createRegistry(db,config,fake).get('ozon').enabled,false);
  shops.update('ozon',{enabled:true,apiKey:'renewed'});
  assert.deepEqual(createRegistry(db,config,fake).credentials('ozon'),{clientId:'321',apiKey:'renewed'});
  rejected(()=>shops.update('ozon',{clientId:'123',apiKey:'other'}),400);
  shops.update('wb', { name: '旧店' });
  const reopened = createRegistry(db, {}, fake);
  assert.equal(reopened.get('wb').name, '旧店');
  assert.equal(reopened.get('wb').configured, false);
  rejected(() => reopened.credentials('wb'), 400);
  rejected(() => reopened.get('missing'), 404);
});

test('default WB enforces identity on first and subsequent key rotations',t=>{
  const config={wb:{token:jwt('old')}};
  const {db,shops}=open(t,config);
  rejected(()=>shops.update('wb',{token:jwt('wrong')}),400);
  shops.update('wb',{token:jwt('old',2),enabled:false});
  const reopened=createRegistry(db,config,fake);
  rejected(()=>reopened.credentials('wb'),409);
  reopened.update('wb',{enabled:true});
  assert.equal(reopened.credentials('wb').token,jwt('old',2));
  rejected(()=>reopened.update('wb',{token:jwt('wrong',3)}),400);
  rejected(()=>reopened.create({name:'copy',platform:'wb',token:jwt('old',3)}),409);
  assert.equal(config.wb.token,jwt('old'));
});

test('new shops isolate secrets, reject duplicates, support pause and rotate the right key', t => {
  const config = { ozon: { clientId: '321', apiKey: 'old-key' } };
  const { db, shops } = open(t, config);
  const input = { name: ' 新 店 ', platform: 'ozon', clientId: '000123', apiKey: 'new-key' };
  const shop = shops.create(input);
  assert.match(shop.id, /^[a-f0-9-]{36}$/);
  assert.equal(shop.name, '新 店');
  assert.equal(shop.legacy, false);
  assert.deepEqual(shops.credentials(shop.id), { clientId: '123', apiKey: 'new-key' });
  assert.doesNotMatch(JSON.stringify(shops.list()), /new-key/);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM local_shop_registry').all()), /new-key/);
  rejected(() => shops.create({ ...input, name: '另店', clientId: '321', apiKey: 'unique' }), 409);
  rejected(() => shops.create({ ...input, name: '另店', clientId: '678', apiKey: 'old-key' }), 409);
  rejected(() => shops.create({ ...input, name: '另店', clientId: '678' }), 409);
  rejected(() => shops.create({ ...input, name: '另店', clientId: '123', apiKey: 'other' }), 409);
  rejected(() => shops.create({ ...input, name: '新   店', clientId: '456', apiKey: 'other' }), 409);
  rejected(() => shops.update(shop.id, { clientId: '456', apiKey: 'other' }), 400);
  rejected(() => shops.update(shop.id, { platform: 'wb' }), 400);
  rejected(() => shops.update(shop.id, { enabled: 'false' }), 400);
  shops.update(shop.id, { enabled: false });
  rejected(() => shops.credentials(shop.id), 409);
  shops.update(shop.id, { name: '改名', enabled: true, apiKey: 'updated-key' });
  assert.equal(shops.credentials(shop.id).apiKey, 'updated-key');
  const reopened = createRegistry(db, config, fake);
  assert.equal(reopened.get(shop.id).name, '改名');
  assert.equal(reopened.credentials(shop.id).apiKey, 'updated-key');
  assert.deepEqual(reopened.credentials('ozon'), config.ozon);
});

test('WB seller identity is stable across key rotations and duplicate checks include legacy and disabled shops', t => {
  const { shops } = open(t, { wb: { token: jwt('old') } });
  const add = (name, token) => shops.create({ name, token, platform: 'wb' });
  rejected(() => add('甲', jwt('old', 2)), 409);
  const one = add('店A', jwt('one'));
  const two = add('店B', jwt('two'));
  rejected(() => add('店ａ', jwt('third')), 409);
  rejected(() => shops.update(one.id, { name: '店B' }), 409);
  rejected(() => shops.update(one.id, { name: '不会保存', token: jwt('two', 2) }), 400);
  assert.equal(shops.get(one.id).name, '店A');
  rejected(() => shops.update(one.id, { token: 'opaque-key' }), 400);
  shops.update(one.id, { token: jwt('one', 2) });
  assert.equal(shops.credentials(one.id).token, jwt('one', 2));
  shops.update(two.id, { enabled: false });
  rejected(() => add('店C', jwt('two', 2)), 409);
  add('另店', 'opaque-token');
  rejected(() => add('另店2', 'opaque-token'), 409);
  shops.create({ platform: 'ozon', name: '店A', clientId: 42, apiKey: 'fake-ozon' });
});

test('bad requests and cryptographic failures are sanitized and never create half-bound shops', t => {
  const { shops, db } = open(t);
  for (const input of [null, {}, { platform: 'wb', name: '  ', token: 'foo' },
    { platform: 'ozon', name: '店１', clientId: '123a', apiKey: 'abc' },
    { platform: 'wb', name: '店２', token: 'x\ny' }]) {
    rejected(() => shops.create(input), 400);
  }
  const testInput = { platform: 'wb', name: '店', token: 'private-token' };
  const fail = () => { throw new Error('private-token'); };
  const broken = createRegistry(db, {}, { seal: fail, unseal: fail });
  assert.throws(() => broken.create(testInput), e => e.status === 500 && !e.message.includes(testInput.token));
  assert.equal(shops.list().length, 2);
  const { id } = shops.create(testInput);
  assert.throws(() => broken.credentials(id), e => e.status === 500 && !e.message.includes(testInput.token));
  assert.equal(shops.credentials(id).token, testInput.token);
});

test('CurrentUser DPAPI round-trip after reopening registry', {
  skip: process.platform !== 'win32' || process.env.TEST_WINDOWS_DPAPI !== '1',
}, t => {
  const { shops, db } = open(t, {}, {});
  const token = 'synthetic-wb-key';
  const { id } = shops.create({ platform: 'wb', name: '本地测试', token });
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM local_shop_registry').all()), /synthetic-wb-key/);
  assert.equal(createRegistry(db, {}).credentials(id).token, token);
});

test('invalid legacy client IDs are private and conflicting or damaged credentials fail closed', t => {
  const { shops, db } = open(t, { ozon: { clientId: 'misplaced-secret', apiKey: 'other' } });
  assert.equal(shops.get('ozon').clientId, '');
  assert.equal(shops.get('ozon').configured, false);
  const { id } = shops.create({ platform: 'wb', name: '工作店', token: jwt('same-seller') });
  const reopened = createRegistry(db, { wb: { token: jwt('same-seller', 2) } }, fake);
  rejected(() => reopened.credentials(id), 409);
  db.prepare('UPDATE local_shop_registry SET secret_blob=? WHERE id=?').run(fake.seal('incorrect'), id);
  rejected(() => shops.credentials(id), 500);
});
