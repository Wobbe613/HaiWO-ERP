import crypto from 'node:crypto';
import { config } from '../config.js';
import { db } from '../db.js';

const parserVersion = 'boc-html-v1';
const currencies = { RUB: '卢布', USD: '美元', EUR: '欧元', CNY: '人民币' };

function clean(value) {
  const text = String(value ?? '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
  return text || null;
}

function number(value) {
  const n = Number(String(value ?? '').replace(/,/g, '').trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}

function publishedAt(value) {
  const text = clean(value);
  if (!text) return null;
  const iso = text.replaceAll('/', '-').replace(' ', 'T');
  return /[+-]\d{2}:?\d{2}$/.test(iso) || iso.endsWith('Z') ? iso : `${iso}+08:00`;
}
export function parseBocRates(html, fetchedAt = new Date().toISOString()) {
  const hash = crypto.createHash('sha256').update(html).digest('hex');
  const rows = [];
  for (const match of html.matchAll(/<tr[^>]*data-currency=['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/tr>/gi)) {
    const currencyName = clean(match[1]);
    const cells = [...match[2].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(m => clean(m[1]));
    if (cells.length < 8) continue;
    const currency = Object.entries(currencies).find(([, name]) => name === currencyName)?.[0];
    if (!currency || currency === 'CNY') continue;
    rows.push({
      provider: 'boc', base_currency: currency, quote_currency: 'CNY', unit: 100,
      spot_buy: number(cells[1]), cash_buy: number(cells[2]),
      spot_sell: number(cells[3]), cash_sell: number(cells[4]),
      conversion_rate: number(cells[5]),
      published_at: publishedAt(cells[6]),
      fetched_at: fetchedAt, source_url: config.boc.ratesUrl, status: 'fresh',
      parser_version: parserVersion, content_hash: hash,
    });
  }
  return rows;
}

export async function fetchBocRates() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(config.boc.ratesUrl, {
      signal: controller.signal,
      headers: { 'User-Agent': 'WB-Ozon-ERP local reference-rate reader' },
    });
    if (!response.ok) throw new Error(`BOC HTTP ${response.status}`);
    const html = await response.text();
    const fetchedAt = new Date().toISOString();
    const rows = parseBocRates(html, fetchedAt);
    if (!rows.length) throw new Error('BOC 页面未解析到支持的货币行');
    const insert = db.prepare(`
      INSERT INTO money_rates
        (provider, base_currency, quote_currency, unit, spot_buy, cash_buy, spot_sell, cash_sell,
         conversion_rate, published_at, fetched_at, source_url, status, parser_version, content_hash)
      VALUES (@provider, @base_currency, @quote_currency, @unit, @spot_buy, @cash_buy, @spot_sell, @cash_sell,
        @conversion_rate, @published_at, @fetched_at, @source_url, @status, @parser_version, @content_hash)
      ON CONFLICT(provider, base_currency, quote_currency, published_at) DO UPDATE SET
        spot_buy=excluded.spot_buy, cash_buy=excluded.cash_buy, spot_sell=excluded.spot_sell,
        cash_sell=excluded.cash_sell, conversion_rate=excluded.conversion_rate,
        fetched_at=excluded.fetched_at, source_url=excluded.source_url, status='fresh',
        parser_version=excluded.parser_version, content_hash=excluded.content_hash
    `);
    for (const row of rows) insert.run(row);
    db.prepare(`UPDATE money_rates SET status='stale'
      WHERE provider='boc' AND fetched_at < datetime('now', '-${Math.max(1, config.boc.staleMinutes)} minutes')`).run();
    return rows.length;
  } finally {
    clearTimeout(timer);
  }
}

export function rateStatus() {
  const rows = db.prepare(`SELECT * FROM money_rates WHERE provider='boc' ORDER BY fetched_at DESC`).all();
  const latest = db.prepare(`SELECT * FROM money_rates WHERE provider='boc' AND base_currency=? AND quote_currency=?
    ORDER BY published_at DESC, fetched_at DESC LIMIT 1`).get('RUB', config.reportingCurrency) || null;
  const staleAfter = config.boc.staleMinutes * 60 * 1000;
  const fetchedMs = latest?.fetched_at ? Date.parse(latest.fetched_at) : NaN;
  const stale = !latest || !Number.isFinite(fetchedMs) || Date.now() - fetchedMs > staleAfter || latest.status === 'stale';
  const lastSuccess = rows.length ? rows.reduce((latestRow, row) => row.fetched_at > latestRow.fetched_at ? row : latestRow, rows[0]).fetched_at : null;
  const nextRunAt = lastSuccess ? new Date(Date.parse(lastSuccess) + config.intervals.ratesMin * 60000).toISOString() : null;
  return { provider: 'boc', source_url: config.boc.ratesUrl, reporting_currency: config.reportingCurrency,
    conversion_policy: 'boc_conversion', reference_only: true, refresh_interval_minutes: config.intervals.ratesMin,
    last_success: lastSuccess, next_run_at: nextRunAt, stale, latest, rows };
}

export function latestRate(baseCurrency, quoteCurrency = config.reportingCurrency) {
  return db.prepare(`SELECT * FROM money_rates WHERE provider='boc' AND base_currency=? AND quote_currency=?
    ORDER BY published_at DESC, fetched_at DESC LIMIT 1`).get(baseCurrency, quoteCurrency) || null;
}
