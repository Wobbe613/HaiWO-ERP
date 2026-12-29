import * as cloud from './codespace.js';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';

class ShopError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function invalid(message) { throw new ShopError(400, message); }
function duplicate() { throw new ShopError(409, '该店铺或密钥已绑定，请检查已有店铺（含停用店铺）'); }
function guarded(work) {
  try { return work(); } catch (error) {
    if (error instanceof ShopError) throw error;
    if (error?.errcode === 2067) duplicate();
    throw new ShopError(500, '无法读写店铺信息，请检查本地数据库');
  }
}

// Only the fixed operation is in argv. Both plaintext and DPAPI bytes use pipes.
function dpapi(operation, input) {
  if (process.platform !== 'win32') throw new Error();
  const script = [
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.Security',
    '$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())',
    '$entropy = [Text.Encoding]::UTF8.GetBytes("HaiWO-ERP/shops/v1")',
    '$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser',
    '$result = [Security.Cryptography.ProtectedData]::' + operation + '($bytes, $entropy, $scope)',
    '[Console]::Write([Convert]::ToBase64String($result))',
  ].join('; ');
  const exe = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(exe, ['-NoProfile', '-NonInteractive', '-Command', script], {
    input, encoding: 'ascii', timeout: 10000, windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  if (result.status !== 0 || !result.stdout) throw new Error();
  return result.stdout;
}

export const protect = process.env.CODESPACES === 'true' ? cloud.seal : secret => dpapi('Protect', Buffer.from(secret).toString('base64'));
export const unprotect = process.env.CODESPACES === 'true' ? cloud.open : blob => Buffer.from(dpapi('Unprotect', blob), 'base64').toString('utf8');
function crypt(fn, value) {
  try {
    const result = fn(value);
    if (typeof result !== 'string' || !result) throw new Error();
    return result;
  } catch {
    throw new ShopError(500, process.env.CODESPACES === 'true' ? '请检查当前 Codespace 的 shop.key，Windows 店铺需要重新绑定' : '无法加解密店铺密钥，请使用绑定时的 Windows 用户运行 ERP');
  }
}

function shopName(value) {
  if (typeof value !== 'string' || /[\p{Cc}\p{Cf}]/u.test(value)) invalid('请输入有效店铺名称');
  const name = value.trim().replace(/\s+/gu, ' ');
  if (!name || [...name].length > 64) invalid('店铺名称需为 1 至 64 个字符');
  return name;
}
const nameKey = name => name.normalize('NFKC').toLowerCase();
const fingerprint = value => createHash('sha256').update(value).digest('hex');
const normalizeId = value => value.replace(/^0+(?=\d)/, '');

function clientIdOf(value) {
  const id = Number.isSafeInteger(value) ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!/^\d{1,32}$/.test(id) || /^0+$/.test(id)) invalid('Ozon Client-Id 必须为正整数');
  return normalizeId(id);
}
function secretOf(value) {
  if (typeof value !== 'string' || !/^[!-~]{1,16384}$/.test(value.trim())) invalid('请填写有效的店铺密钥');
  return value.trim();
}

// The JWT payload is only a local collision check, never proof of authorization.
function wbIdentity(token) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const { sid } = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (typeof sid === 'string' || Number.isSafeInteger(sid)) {
      const id = String(sid).trim().toLowerCase();
      if (id) return fingerprint(id);
    }
  } catch { /* Some older credentials do not carry a readable seller ID. */ }
  return null;
}

export function createRegistry(db, config, { seal = protect, unseal = unprotect } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS local_shop_registry (
    id TEXT PRIMARY KEY, platform TEXT NOT NULL CHECK(platform IN ('wb','ozon')),
    name TEXT NOT NULL, name_key TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
    client_id TEXT, secret_blob TEXT, secret_hash TEXT, seller_hash TEXT,
    UNIQUE(platform,name_key), UNIQUE(platform,secret_hash), UNIQUE(platform,seller_hash)
  )`);
  const seed = db.prepare('INSERT INTO local_shop_registry(id,platform,name,name_key) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING');
  for (const [platform, name] of [['wb', 'WB 默认店铺'], ['ozon', 'Ozon 默认店铺']]) {
    seed.run(platform, platform, name, nameKey(name));
  }
  const find = db.prepare('SELECT * FROM local_shop_registry WHERE id=?');
  const all = db.prepare('SELECT * FROM local_shop_registry ORDER BY rowid');
  const sameName = db.prepare('SELECT 1 FROM local_shop_registry WHERE platform=? AND name_key=? AND id<>?');
  const sameSeller = db.prepare('SELECT 1 FROM local_shop_registry WHERE platform=? AND id<>? AND (secret_hash=? OR seller_hash=?)');
  function read(id) {
    const row = typeof id === 'string' && find.get(id);
    if (!row) throw new ShopError(404, '店铺不存在');
    return row;
  }
  function defaults(platform) {
    return platform === 'wb'
      ? { clientId: '', secret: config.wb?.token?.trim() || '' }
      : { clientId: String(config.ozon?.clientId ?? '').trim(), secret: config.ozon?.apiKey?.trim() || '' };
  }
  function info(row) {
    const { id, platform, name } = row;
    const legacy = id === platform;
    const source = legacy && !row.secret_blob ? defaults(platform) : { clientId: row.client_id || '', secret: row.secret_blob };
    const clientId = /^\d+$/.test(source.clientId) && !/^0+$/.test(source.clientId) ? source.clientId : '';
    const configured = Boolean(source.secret) && (platform === 'wb' || Boolean(clientId));
    return { id, platform, name, configured, enabled: Boolean(row.enabled), legacy, clientId };
  }
  function checkName(platform, id, name) {
    if (sameName.get(platform, nameKey(name), id)) throw new ShopError(409, '同一平台下已有同名店铺');
  }
  function checkLegacy(platform, hash, seller) {
    const { clientId, secret } = defaults(platform);
    const identity = platform === 'wb' ? wbIdentity(secret) : clientId && fingerprint(normalizeId(clientId));
    if ((secret && hash === fingerprint(secret)) || (seller && seller === identity)) duplicate();
  }
  function bind(platform, id, clientId, value, previousSeller) {
    const secret = secretOf(value);
    const hash = fingerprint(secret);
    const seller = platform === 'wb' ? wbIdentity(secret) : fingerprint(clientId);
    if (previousSeller && seller !== previousSeller) invalid('新密钥与原店铺身份不符，请另行添加店铺');
    if(id!==platform) checkLegacy(platform, hash, seller);
    if (sameSeller.get(platform, id, hash, seller)) duplicate();
    return [crypt(seal, secret), hash, seller];
  }
  function credentials(id) {
    const row = read(id);
    const shop = info(row);
    if (!shop.enabled) throw new ShopError(409, '该店铺已停用');
    if (!shop.configured) invalid('该店铺尚未配置密钥');
    let secret;
    if (shop.legacy && !row.secret_blob) secret = defaults(shop.platform).secret;
    else {
      if(!shop.legacy) checkLegacy(shop.platform, row.secret_hash, row.seller_hash);
      secret = crypt(unseal, row.secret_blob);
      if (fingerprint(secret) !== row.secret_hash) throw new ShopError(500, '店铺密钥校验失败，请重新绑定');
    }
    return shop.platform === 'wb' ? { token: secret } : { clientId: shop.clientId, apiKey: secret };
  }
  function create(input) {
    const platform = input?.platform;
    if (!['wb', 'ozon'].includes(platform)) invalid('请选择 WB 或 Ozon 平台');
    const name = shopName(input.name);
    const id = randomUUID();
    checkName(platform, id, name);
    const clientId = platform === 'ozon' ? clientIdOf(input.clientId) : null;
    const binding = bind(platform, id, clientId, platform === 'wb' ? input.token : input.apiKey);
    db.prepare('INSERT INTO local_shop_registry(id,platform,name,name_key,client_id,secret_blob,secret_hash,seller_hash) VALUES(?,?,?,?,?,?,?,?)')
      .run(id, platform, name, nameKey(name), clientId, ...binding);
    return info(read(id));
  }
  function update(id, patch) {
    const row = read(id);
    const { platform, legacy } = info(row);
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) invalid('请填写店铺信息');
    const key = platform === 'wb' ? 'token' : 'apiKey';
    const allowed = ['name', 'enabled', key, 'clientId', 'platform'];
    if (Object.keys(patch).some(k => !allowed.includes(k))) invalid('不支持该店铺字段');
    if ('platform' in patch && patch.platform !== platform) invalid('店铺平台不可更改');
    let clientId=info(row).clientId || null;
    if ('clientId' in patch) {
      const given=clientIdOf(patch.clientId);
      if(platform!=='ozon'||(clientId && given!==normalizeId(clientId))) invalid('Client-Id 不可更改，请另行添加店铺');
      clientId=given;
    }
    if(key in patch && platform==='ozon' && !clientId) invalid('请填写 Client-Id');
    if ('enabled' in patch && typeof patch.enabled !== 'boolean') invalid('店铺启用状态无效');
    const name = 'name' in patch ? shopName(patch.name) : row.name;
    checkName(platform, id, name);
    const enabled = 'enabled' in patch ? Number(patch.enabled) : row.enabled;
    // The first override must identify the same seller as the original config.
    const original=legacy && !row.secret_blob ? defaults(platform) : null;
    const previous=row.seller_hash || (platform==='wb' && original?.secret ? wbIdentity(original.secret) : null);
    const binding = key in patch ? bind(platform, id, clientId, patch[key], previous)
      : [row.secret_blob, row.secret_hash, row.seller_hash];
    db.prepare('UPDATE local_shop_registry SET name=?, name_key=?, enabled=?, client_id=?, secret_blob=?, secret_hash=?, seller_hash=? WHERE id=?')
      .run(name, nameKey(name), enabled, binding[0]?clientId:null, ...binding, id);
    return info(read(id));
  }
  return {
    list: () => guarded(() => all.all().map(info)),
    get: id => guarded(() => info(read(id))),
    credentials: id => guarded(() => credentials(id)),
    create: input => guarded(() => create(input)),
    update: (id, patch) => guarded(() => update(id, patch)),
  };
}
