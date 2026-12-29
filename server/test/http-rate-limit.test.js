import test from 'node:test';
import assert from 'node:assert/strict';
import { requestJson } from '../src/connectors/http.js';

test('WB finance retries retain the full one-minute endpoint gap after a server error', async () => {
  const originals = { now: Date.now, fetch: globalThis.fetch, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  let clock = 100000;
  const attempts = [];
  Date.now = () => clock;
  globalThis.setTimeout = (callback, delay) => {
    if (delay !== 12345) { clock += delay; queueMicrotask(callback); }
    return Symbol('timer');
  };
  globalThis.clearTimeout = () => {};
  globalThis.fetch = async () => {
    attempts.push(clock);
    return attempts.length === 1 ? new Response('{"message":"temporary"}', { status: 500 }) : new Response('[]', { status: 200 });
  };
  try {
    assert.deepEqual(await requestJson('https://finance.example.test/retry', { method: 'POST', minRequestGapMs: 61000, timeoutMs: 12345 }), []);
    assert.equal(attempts.length, 2);
    assert.ok(attempts[1] - attempts[0] >= 61000);
  } finally {
    Date.now = originals.now;
    globalThis.fetch = originals.fetch;
    globalThis.setTimeout = originals.setTimeout;
    globalThis.clearTimeout = originals.clearTimeout;
  }
});

test('response metadata distinguishes confirmed HTTP 204 from a malformed null payload', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(null, { status: 204 });
    assert.deepEqual(await requestJson('https://finance.example.test/empty-204', { minRequestGapMs: 0, withResponse: true }), { status: 204, data: null });
    globalThis.fetch = async () => new Response('null', { status: 200 });
    assert.deepEqual(await requestJson('https://finance.example.test/null-200', { minRequestGapMs: 0, withResponse: true }), { status: 200, data: null });
  } finally { globalThis.fetch = original; }
});
