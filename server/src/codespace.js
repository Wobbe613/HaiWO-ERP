import { readFileSync } from 'node:fs';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export function cloudRequest(host, origin, port) {
  const name = process.env.CODESPACE_NAME;
  if (!name || process.env.CODESPACES !== 'true') return false;
  const domain = process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || 'app.github.dev';
  const address = name + '-' + port + '.' + domain;
  return [address, 'localhost:'+port, '127.0.0.1:'+port].includes(host)
    && (!origin || origin === 'https://' + address);
}

function key() {
  return readFileSync(process.env.HAIWO_KEY_FILE);
}
export function seal(secret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(secret,'utf8'), cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64');
}
export function open(blob) {
  const bytes = Buffer.from(blob,'base64');
  const cipher = createDecipheriv('aes-256-gcm', key(), bytes.subarray(0,12));
  cipher.setAuthTag(bytes.subarray(12,28));
  return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8');
}
