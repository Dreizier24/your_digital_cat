import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi } from '../src/api.mjs';
test('ordinary API requests use a short configurable deadline and emit redacted timings', async () => {
  const timings = [];
  const api = createApi('123:secret', async (_url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true });
  }), { timeoutMs: 20, onTiming: value => timings.push(value) });
  // Keep the test alive: AbortSignal.timeout itself uses an unref'ed timer.
  const keepAlive = setTimeout(() => {}, 500);
  try { await assert.rejects(() => api('getMe'), /Telegram недоступен/); }
  finally { clearTimeout(keepAlive); }
  assert.equal(timings[0].method, 'getMe'); assert.equal(timings[0].ok, false);
  assert.ok(timings[0].ms < 300); assert.ok(!JSON.stringify(timings).includes('secret'));
});
test('a stalled callback acknowledgment does not block delivery of the actual answer', async () => {
  const { Bot } = await import('../src/bot.mjs');
  const calls = [];
  const bot = new Bot({ user: () => ({ diary: [], days: {} }) }, async method => {
    calls.push(method);
    if (method === 'answerCallbackQuery') { await new Promise(resolve => setTimeout(resolve, 120)); throw new Error('network'); }
    return {};
  });
  await bot.handle({ callback_query: { id: 'q', data: 'top', message: { chat: { id: 1, type: 'private' }, text: 'Previous answer' } } });
  assert.ok(calls.includes('sendMessage'));
});
test('proxy discovery completes before the per-request deadline starts', async () => {
  const request = async (_url, { signal }) => {
    assert.equal(signal.aborted, false);
    return { json: async () => ({ ok: true, result: 'ready' }) };
  };
  request.prepare = async () => new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(await createApi('123:secret', request, { timeoutMs: 10 })('getMe'), 'ready');
});
