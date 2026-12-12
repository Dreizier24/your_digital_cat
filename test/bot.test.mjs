import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.mjs';
import { Bot, menu, dayKey } from '../src/bot.mjs';
import { createApi } from '../src/api.mjs';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'phone-bot-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new Store(dir); await store.load();
  const calls = [];
  const bot = new Bot(store, async (method, body) => { calls.push({ method, ...body }); }, { now: () => new Date('2026-12-10T12:00:00Z') });
  const message = (text, id = 1, type = 'private') => bot.handle({ message: { chat: { id, type }, text } });
  const click = (data, id = 1) => bot.handle({ callback_query: { id: 'query', data, message: { chat: { id, type: 'private' } } } });
  return { dir, store, calls, message, click, last: () => calls.at(-1) };
}
test('all reachable buttons return bounded Telegram messages and valid keyboards', async t => {
  const f = await fixture(t); await f.message('/start');
  const pending = [...menu.inline_keyboard.flat().map(b => b.callback_data), 'delete', 'help'];
  const seen = new Set();
  while (pending.length) {
    const action = pending.shift(); if (seen.has(action)) continue;
    seen.add(action); await f.click(action);
    const result = f.last(); assert.equal(result.method, 'sendMessage', action);
    assert.ok(result.text.length > 0 && result.text.length <= 4096, action);
    for (const row of result.reply_markup.inline_keyboard) for (const b of row) {
      assert.ok(Buffer.byteLength(b.callback_data) <= 64);
      pending.push(b.callback_data);
    }
  }
  for (const action of ['detail:limit', 'detail:focus', 'detail:sleep', 'detail:notifications', 'detail:replace', 'more:relations', 'more:study', 'week', 'today', 'examples', 'entries', 'delete:confirm']) assert.ok(seen.has(action), action);
});
test('diary persists after restart, user isolation, length rejection, deletion confirmation', async t => {
  const f = await fixture(t);
  await f.click('entry'); await f.message('x'.repeat(1501)); assert.equal(f.store.user(1).diary.length, 0);
  await f.message('Время: 12:00 | До: работа | Мысль: скучно | Вместо этого: прогулка');
  assert.equal(f.store.user(1).diary.length, 1);
  await f.store.save(); const second = new Store(f.dir); await second.load();
  assert.equal(second.user(1).diary.length, 1); assert.equal(second.user(2).diary.length, 0);
  await f.click('entries', 2); assert.match(f.last().text, /пока нет/);
  await f.message('/delete_data'); assert.equal(f.store.user(1).diary.length, 1);
  await f.click('delete:confirm'); await f.store.save(); await second.load(); assert.equal(second.user(1).diary.length, 0);
});
test('tracker marks idempotently, clears and respects timezone rollover', async t => {
  const f = await fixture(t);
  await f.click('mark:yes'); await f.click('mark:yes');
  assert.deepEqual(f.store.user(1).days, { '2026-12-10': true });
  assert.equal(f.last().text.match(/2026-12-/g).length, 7);
  await f.click('mark:no'); assert.deepEqual(f.store.user(1).days, {});
  assert.equal(dayKey(new Date('2026-12-10T22:30:00Z')), '2026-12-11');
});
test('free text matching, extra advice, cancel, unknown input, nontext and group privacy', async t => {
  const f = await fixture(t);
  await f.click('personal'); await f.message('Мешает спать по ночам'); assert.match(f.last().text, /😴 Сон/);
  await f.click('more:sleep'); assert.match(f.last().text, /Заряжайте/);
  await f.click('personal'); await f.message('непонятная ситуация'); assert.match(f.last().text, /Выберите ситуацию/);
  await f.click('entry'); await f.message('/cancel'); await f.message('не записывать'); assert.equal(f.store.user(1).diary.length, 0);
  await f.message(undefined); assert.match(f.last().text, /Выберите раздел/);
  await f.message('/diary', 99, 'group'); assert.match(f.last().text, /личный чат/); assert.equal(f.store.data.users[99], undefined);
  await f.click('topic:obsolete'); assert.match(f.last().text, /устарела/);
});
test('API encodes requests, returns results, preserves rate limit and redacts network errors', async () => {
  let captured;
  const api = createApi('123:secret', async (url, options) => { captured = { url, options }; return { json: async () => ({ ok: true, result: 42 }) }; });
  assert.equal(await api('sendMessage', { text: 'Привет' }), 42);
  assert.equal(JSON.parse(captured.options.body).text, 'Привет');
  const limit = createApi('123:secret', async () => ({ json: async () => ({ ok: false, error_code: 429, parameters: { retry_after: 12 } }) }));
  await assert.rejects(() => limit('getMe'), e => e.code === 429 && e.retryAfter === 12);
  const broken = createApi('123:secret', async () => { throw new Error('https://api.telegram.org/bot123:secret'); });
  await assert.rejects(() => broken('getMe'), e => !e.message.includes('secret') && /сети/.test(e.message));
});
