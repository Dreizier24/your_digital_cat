import test from 'node:test';
import assert from 'node:assert/strict';
import { Bot } from '../src/bot.mjs';
function fixture(failSend = false, failDelete = false) {
  const calls = []; let id = 100;
  const user = { diary: [], days: {}, mode: null };
  const store = { data: { users: { 1: user } }, user: () => user };
  const bot = new Bot(store, async (method, body) => {
    calls.push({ method, ...body });
    if (method === 'sendMessage' && failSend) throw new Error('network');
    if (method === 'deleteMessage' && failDelete) throw new Error('expired');
    return { message_id: ++id };
  });
  const click = (data, message_id, text) => bot.handle({ callback_query: { id: 'query', data, message: { message_id, text, chat: { id: 1, type: 'private' } } } });
  return { calls, bot, click, user };
}
test('clicked navigation is deleted only after next reply succeeds; answers are retained', async () => {
  const f = fixture();
  await f.bot.handle({ message: { text: '/menu', chat: { id: 1, type: 'private' } } });
  const menuId = f.calls.find(c => c.method === 'sendMessage') && 101;
  await f.click('topic:limit', menuId, 'Выберите нужный раздел:');
  assert.ok(f.calls.some(c => c.method === 'deleteMessage' && c.message_id === menuId));
  assert.equal(f.calls.at(-2).method, 'sendMessage');
  assert.equal(f.calls.at(-1).method, 'deleteMessage');
  f.calls.length = 0;
  await f.click('menu', 103, '🔒 Хочу поставить лимит на соцсети\n\nЛимиты на приложения');
  assert.ok(!f.calls.some(c => c.method === 'deleteMessage'));
});
test('failed reply never deletes source, old menus are recognized, delete errors do not block response', async () => {
  const failed = fixture(true);
  await assert.rejects(() => failed.click('top', 10, 'Выберите нужный раздел:'));
  assert.ok(!failed.calls.some(c => c.method === 'deleteMessage'));
  const expired = fixture(false, true);
  await expired.click('top', 10, 'Выберите нужный раздел:');
  assert.ok(expired.calls.some(c => c.method === 'deleteMessage'));
  assert.ok(expired.calls.some(c => c.method === 'sendMessage'));
});
