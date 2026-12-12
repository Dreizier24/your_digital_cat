import 'dotenv/config';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Store } from './store.mjs';
import { Bot } from './bot.mjs';
import { createApi } from './api.mjs';
import { createTransport } from './proxy.mjs';

async function main() {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token)) throw new Error('Укажите BOT_TOKEN в .env. Скопируйте .env.example в .env и добавьте токен от @BotFather.');
  const tz = process.env.TZ || 'Europe/Moscow';
  new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format();
  const store = new Store(resolve(process.env.DATA_DIR || 'data'));
  await store.load();
  const transport = createTransport();
  console.log(`Сеть: ${transport.mode}.`);
  const api = createApi(token, transport.request, { onTiming: process.env.BOT_METRICS === 'true' ? entry => console.log(JSON.stringify({ time: new Date().toISOString(), ...entry })) : undefined });
  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopping = true; });
  const startupRequest = async (method, body) => {
    while (!stopping) {
      try { return await api(method, body); }
      catch (e) {
        if ([401, 404, 409].includes(e.code)) throw e;
        console.error(e.message);
        if (!stopping) await sleep(Math.min(60000, Math.max(1000, (e.retryAfter || 5) * 1000)));
      }
    }
    return null;
  };
  const me = await startupRequest('getMe');
  if (stopping) return;
  console.log(`Telegram подтвердил @${me.username}.`);
  const webhook = await startupRequest('getWebhookInfo');
  if (stopping) return;
  if (webhook.url) throw new Error('У бота настроен webhook. Для этого проекта нужен отдельный бот без webhook или его отключение владельцем.');
  await startupRequest('setMyCommands', { commands: [
    ['start', 'Начать'], ['menu', 'Главное меню'], ['today', 'План на сегодня'], ['plan', 'План на 7 дней'],
    ['diary', 'Дневник триггеров'], ['tracker', 'Трекер'], ['help', 'Помощь'], ['cancel', 'Отмена ввода'], ['delete_data', 'Удалить мои данные']
  ].map(([command, description]) => ({ command, description })) });
  if (stopping) return;
  const bot = new Bot(store, api, { tz });
  console.log(`Бот @${me.username} запущен. Для остановки нажмите Ctrl+C.`);
  while (!stopping) {
    try {
      const updates = await api('getUpdates', { offset: store.data.offset, timeout: 25, allowed_updates: ['message', 'callback_query'] });
      for (const update of updates) {
        if (stopping) break;
        await bot.handle(update);
        store.data.offset = update.update_id + 1;
        await store.save();
      }
    } catch (e) {
      if ([401, 404, 409].includes(e.code)) throw new Error(e.code === 409 ? 'Конфликт: остановите другой экземпляр бота или проверьте webhook.' : 'Токен отклонён Telegram. Проверьте BOT_TOKEN.');
      // Do not log request URLs, tokens, incoming messages or diary entries.
      console.error(e.message);
      if (!stopping) await sleep(Math.min(60000, Math.max(1000, (e.retryAfter || 5) * 1000)));
    }
  }
  await store.save();
  console.log('Бот остановлен. Данные сохранены.');
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
