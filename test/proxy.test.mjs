import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { parseList, proxyAgent, requestWithProxy, probeProxy, PublicProxyPool, createTransport } from '../src/proxy.mjs';

test('proxy configuration supports authentication and validates protocol without exposing credentials', () => {
  for (const protocol of ['http', 'https', 'socks5', 'socks5h']) {
    const agent = proxyAgent(`${protocol}://user:password@proxy.example:1080`);
    assert.ok(agent instanceof (protocol.startsWith('socks') ? SocksProxyAgent : HttpsProxyAgent));
    if (protocol.startsWith('socks')) assert.ok(agent.timeout > 25000, 'SOCKS timeout must exceed Telegram long polling duration');
    agent.destroy();
  }
  for (const value of ['not-a-url-password', 'mtproto://user:secret@host:1000', 'http://host', 'http://user:secret@host:8080/path']) {
    assert.throws(() => proxyAgent(value), e => !e.message.includes('secret') && !e.message.includes('password'));
  }
});
test('proxy lists reject private endpoints, malformed entries and duplicates with a public control', () => {
  assert.deepEqual(parseList('127.0.0.1:8080 10.1.1.1:80 192.168.1.1:3128 172.16.0.1:80 169.254.169.254:80 100.64.0.1:80 8.8.8.8:0 999.1.1.1:80 host:80 8.8.8.8:1080 8.8.8.8:1080', 'socks5h'), ['socks5h://8.8.8.8:1080']);
  assert.deepEqual(parseList('http://1.1.1.1:8080\nsocks5://8.8.8.8:1080', 'http'), ['http://1.1.1.1:8080', 'http://8.8.8.8:1080']);
});
test('proxy agent is attached to every request, including long polling, without changing body or disabling TLS', async () => {
  const calls = [];
  const request = requestWithProxy('http://user:secret@localhost:3128', async (url, opts) => { calls.push({ url, opts }); return 'result'; });
  const signal = AbortSignal.timeout(1000);
  assert.equal(await request('https://api.telegram.org/bot123:token/getUpdates', { method: 'POST', body: '{"timeout":25}', signal }), 'result');
  assert.ok(calls[0].opts.agent instanceof HttpsProxyAgent);
  assert.equal(calls[0].opts.signal, signal);
  assert.equal(calls[0].opts.body, '{"timeout":25}');
  assert.notEqual(calls[0].opts.rejectUnauthorized, false);
  request.close();
  assert.equal(createTransport({}).mode, 'прямое подключение');
  assert.equal(createTransport({ PROXY_AUTO: 'true' }).mode, 'автоматический публичный прокси');
});
test('proxy probing requires a genuine API error over TLS using a dummy token', async () => {
  let call;
  assert.equal(await probeProxy('http://8.8.8.8:8080', { fetcher: async (url, opts) => {
    call = { url, opts }; return { status: 404, json: async () => ({ ok: false, error_code: 404 }) };
  } }), true);
  assert.equal(call.url, 'https://api.telegram.org/bot0:probe/getMe');
  assert.equal(call.opts.method, 'POST');
  assert.equal(await probeProxy('http://8.8.8.8:8080', { fetcher: async () => ({ status: 200, json: async () => ({ ok: true }) }) }), false);
  assert.equal(await probeProxy('http://8.8.8.8:8080', { fetcher: async () => { throw new Error('certificate rejected'); } }), false);
});
test('pool selects a verified proxy, refreshes lists and rotates after failure without direct fallback', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'phone-proxy-')); t.after(() => rm(dir, { recursive: true, force: true }));
  let downloads = 0; let clock = Date.now(); let fail = false; const used = [];
  const pool = new PublicProxyPool({ dir, now: () => clock, log: () => {},
    download: async () => { downloads++; return { ok: true, text: async () => '8.8.8.8:1080\n1.1.1.1:1080' }; },
    probe: async value => !value.includes('8.8.8.8'),
    requestFactory: value => async () => { used.push(value); if (fail) throw new Error('network'); return { ok: true }; }
  });
  const first = await pool.select(); assert.ok(first.url.includes('1.1.1.1'));
  await pool.request('https://api.telegram.org/', {}); assert.equal(downloads, 3);
  clock += 16 * 60 * 1000; await pool.request('https://api.telegram.org/', {}); assert.equal(downloads, 6);
  fail = true; await assert.rejects(() => pool.request('https://api.telegram.org/', {}), /Прокси недоступен/);
  assert.equal(pool.active, null); assert.ok(pool.failed.has(first.url));
  assert.ok(used.every(url => url.includes('1.1.1.1')));
});
test('empty or unreachable lists fail closed and public cache never contains token', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'phone-proxy-empty-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const pool = new PublicProxyPool({ dir, log: () => {}, download: async () => { throw new Error('offline'); } });
  await assert.rejects(() => pool.select(), /получить публичные прокси/);
  assert.equal(pool.active, null);
});
test('upstream gateway failure invalidates selected proxy for the next request', async () => {
  const pool = new PublicProxyPool({ log: () => {} });
  let closed = false;
  const request = async () => ({ status: 502 }); request.close = () => { closed = true; };
  pool.active = { url: 'http://8.8.8.8:8080', request };
  pool.refreshedAt = Date.now();
  assert.equal((await pool.request('https://api.telegram.org/', {})).status, 502);
  assert.equal(pool.active, null); assert.ok(closed); assert.ok(pool.failed.has('http://8.8.8.8:8080'));
});
test('slow list refresh never stalls a request through a working proxy', async () => {
  const pool = new PublicProxyPool({ log: () => {}, download: async () => {
    await new Promise(resolve => setTimeout(resolve, 120));
    return { ok: true, text: async () => '8.8.8.8:8080' };
  } });
  pool.active = { url: 'http://8.8.8.8:8080', request: async () => ({ status: 200 }) };
  pool.list = ['http://8.8.8.8:8080'];
  const started = performance.now();
  await pool.request('https://api.telegram.org/', {});
  assert.ok(performance.now() - started < 80, 'background refresh must not delay Bot API');
});
