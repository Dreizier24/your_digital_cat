import { telegramDirect } from './telegram-direct.mjs';
import nodeFetch from 'node-fetch';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
export const sources = [
  ['https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks5.txt', 'socks5h'],
  ['https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt', 'http'],
  ['https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/socks5/data.txt', 'socks5h']
];
export function proxyAgent(value, { timeout = 45000, signal } = {}) {
  let url;
  try { url = new URL(value); } catch { throw new Error('PROXY_URL: нужен полный адрес прокси с протоколом и портом.'); }
  if (!['http:', 'https:', 'socks5:', 'socks5h:'].includes(url.protocol)) throw new Error('PROXY_URL: поддерживаются HTTP, HTTPS, SOCKS5 и SOCKS5H. MTProto не подходит для Bot API.');
  if (!url.hostname || !url.port || url.pathname !== '' && url.pathname !== '/' || url.search || url.hash) throw new Error('PROXY_URL: некорректный адрес прокси.');
  const options = { timeout, keepAlive: true, maxSockets: 4, maxFreeSockets: 2 };
  return url.protocol.startsWith('socks') ? new SocksProxyAgent(url, { ...options, socketOptions: { signal } }) : new HttpsProxyAgent(url, { ...options, signal });
}
// Lists are untrusted: accept only public IPv4 endpoints, never local networks.
export function parseList(text, protocol) {
  const found = [];
  for (const row of text.split(/\s+/)) {
    const value = row.replace(/^(?:socks5h?|https?):\/\//, '');
    const match = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/.exec(value);
    if (!match) continue;
    const parts = match[1].split('.').map(Number); const [a, b] = parts;
    if (parts.join('.') !== match[1]) continue;
    if (parts.some(n => n > 255) || a === 0 || a === 10 || a === 127 || a >= 224 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127 || +match[2] < 1 || +match[2] > 65535) continue;
    found.push(`${protocol}://${match[1]}:${+match[2]}`);
  }
  return [...new Set(found)];
}
export function requestWithProxy(value, fetcher = nodeFetch, timeout = 45000) {
  const lifecycle = new AbortController();
  const agent = proxyAgent(value, { timeout, signal: lifecycle.signal });
  const request = (url, options = {}) => fetcher(url, { ...options, agent });
  request.close = () => { lifecycle.abort(); agent.destroy(); };
  return request;
}
export async function probeProxy(value, { fetcher = nodeFetch, signal, request: preparedRequest } = {}) {
  const request = preparedRequest ?? requestWithProxy(value, fetcher, 6000);
  try {
    // Exercise the same API route and POST method, without sending a real token.
    const res = await request('https://api.telegram.org/bot0:probe/getMe', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' }, redirect: 'manual', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000) });
    const body = await res.json();
    return [401, 404].includes(res.status) && body.ok === false && body.error_code === res.status;
  } catch { return false; } finally { if (!preparedRequest) request.close(); }
}
export class PublicProxyPool {
  constructor({ dir = './data', download = nodeFetch, probe = probeProxy, requestFactory = requestWithProxy, now = Date.now, log = console.log } = {}) {
    Object.assign(this, { dir, download, probe, requestFactory, now, log });
    this.list = []; this.refreshedAt = 0; this.active = null; this.selecting = null; this.failed = new Set();
  }
  async refresh() {
    if (this.list.length && this.now() - this.refreshedAt < 15 * 60 * 1000) return;
    const results = await Promise.allSettled(sources.map(async ([url, protocol]) => {
      const res = await this.download(url, { signal: AbortSignal.timeout(12000), size: 2 * 1024 * 1024 });
      if (!res.ok) throw new Error('list unavailable');
      return parseList(await res.text(), protocol);
    }));
    const lists = results.filter(r => r.status === 'fulfilled').map(r => r.value);
    const merged = [];
    // Interleave sources so a dead first list does not starve the others.
    for (let i = 0; i < Math.max(0, ...lists.map(l => l.length)); i++) for (const list of lists) if (list[i]) merged.push(list[i]);
    if (merged.length) {
      this.list = [...new Set(merged)]; this.refreshedAt = this.now();
      this.failed = new Set([...this.failed].filter(value => this.list.includes(value)));
    }
    if (!this.list.length) throw new Error('Не удалось получить публичные прокси с GitHub. Повторим подключение позже.');
  }
  async select() {
    if (this.selecting) return this.selecting;
    this.selecting = this.find();
    try { return await this.selecting; } finally { this.selecting = null; }
  }
  async find() {
    if (!this.list.length) {
      try {
        const cached = JSON.parse(await readFile(join(this.dir, 'public-proxy.json'), 'utf8'));
        if (typeof cached.url === 'string' && !this.failed.has(cached.url) && this.now() - cached.at < 86400000 && parseList(cached.url, cached.url.startsWith('http:') ? 'http' : 'socks5h').includes(cached.url)) {
          const request = this.requestFactory(cached.url);
          if (await this.probe(cached.url, { request })) return this.activate(cached.url, request);
          request.close?.(); this.failed.add(cached.url);
        }
      } catch { /* Cache is optional. */ }
    }
    await this.refresh();
    const candidates = this.list.filter(p => !this.failed.has(p)).slice(0, 180);
    let cursor = 0; let winner;
    const cancel = new AbortController();
    const timer = setTimeout(() => cancel.abort(), 25000);
    try { await Promise.all(Array.from({ length: Math.min(12, candidates.length) }, async () => {
      while (!winner && !cancel.signal.aborted && cursor < candidates.length) {
        const value = candidates[cursor++];
        const request = this.requestFactory(value);
        if (await this.probe(value, { signal: cancel.signal, request })) {
          if (!winner) { winner = { url: value, request }; cancel.abort(); }
          else request.close?.();
        } else { request.close?.(); if (!winner) this.failed.add(value); }
      }
    })); } finally { clearTimeout(timer); }
    if (!winner) { if (!candidates.length) { this.failed.clear(); this.refreshedAt = 0; } throw new Error('Рабочий публичный прокси пока не найден. Повторим поиск; можно задать свой PROXY_URL.'); }
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, 'public-proxy.json'), JSON.stringify({ url: winner.url, at: this.now() }));
    return this.activate(winner.url, winner.request);
  }
  activate(url, request) {
    this.active?.request.close?.();
    this.active = { url, request: request ?? this.requestFactory(url) };
    this.log('Прокси: подключение к Telegram проверено, адрес выбран автоматически.');
    return this.active;
  }
  async request(url, options) {
    if (!this.active) await this.select();
    // Refresh metadata periodically, without replacing a healthy connection.
    if (this.now() - this.refreshedAt >= 15 * 60 * 1000 && !this.refreshing) {
      this.refreshing = this.refresh().catch(() => {}).finally(() => { this.refreshing = null; });
    }
    const active = this.active;
    try {
      const response = await active.request(url, options);
      if ([407, 502, 503, 504].includes(response.status) && !/\/(answerCallbackQuery|deleteMessage)$/.test(new URL(url).pathname)) {
        this.failed.add(active.url); active.request.close?.(); if (this.active === active) this.active = null;
      }
      return response;
    }
    catch {
      if (/\/(answerCallbackQuery|deleteMessage)$/.test(new URL(url).pathname)) throw new Error('Вспомогательный запрос недоступен.');
      this.failed.add(active.url); active.request.close?.(); if (this.active === active) this.active = null;
      // Do not replay a possibly delivered sendMessage; the update loop decides retry.
      throw new Error('Прокси недоступен. Следующее подключение выберет другой сервер.');
    }
  }
}
export function createTransport(env = process.env) {
  if (env.PROXY_URL?.trim()) return { request: requestWithProxy(env.PROXY_URL.trim()), mode: 'заданный прокси' };
  if (env.PROXY_AUTO === 'true') {
    const pool = new PublicProxyPool({ dir: env.DATA_DIR || './data' });
    const request = pool.request.bind(pool);
    request.prepare = async () => { if (!pool.active) await pool.select(); };
    return { request, mode: 'автоматический публичный прокси' };
  }
  if (env.TELEGRAM_API_IPV4?.trim()) return telegramDirect(env.TELEGRAM_API_IPV4.trim());
  return { request: fetch, mode: 'прямое подключение' };
}
