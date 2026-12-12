import { topics, topLabel, top, caveat, checklist, week, situations, numbered } from './content.mjs';
import { shortVariants, chooseVariant } from './variants.mjs';
const btn = (text, callback_data) => ({ text, callback_data });
const markup = rows => ({ inline_keyboard: rows });
const back = [btn('🏠 Главное меню', 'menu')];
// Only navigation prompts are disposable. Unknown text is always preserved.
export function isNavigation(text = '') {
  return text === 'Выберите нужный раздел:' ||
    text.startsWith('Привет! Помогу пользоваться телефоном осознаннее. Выберите, с чего начать.') ||
    text.startsWith('Что мешает больше всего? Выберите ситуацию') ||
    text.startsWith('Отправьте запись одним сообщением (до 1500 символов):') ||
    text === 'Удалить все ваши записи и отметки? Это действие нельзя отменить.' ||
    text === 'Выберите раздел меню. Для совета по тексту сначала нажмите «Индивидуальный совет».' ||
    text === 'Кнопка устарела. Выберите раздел:';
}
export const menu = markup([
  ...topics.map(t => [btn(t[1], `topic:${t[0]}`)]), [btn(topLabel, 'top')],
  [btn('🎯 Индивидуальный совет', 'personal')],
  [btn('📅 План на 7 дней', 'week'), btn('✅ План на сегодня', 'today')],
  [btn('📓 Дневник триггеров', 'diary'), btn('📊 Трекер на неделю', 'tracker')],
  [btn('ℹ️ О боте', 'about')]
]);
export function dayKey(date = new Date(), tz = 'Europe/Moscow') {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
function dates(today) {
  return Array.from({ length: 7 }, (_, i) => { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 6 + i); return d.toISOString().slice(0, 10); });
}
export function classify(text) {
  const t = text.toLowerCase();
  if (/сон|спать|сна|ноч|засып|бессон/.test(t)) return 'sleep';
  if (/уч[её]б|урок|экзам|студ|школ|задан/.test(t)) return 'study';
  if (/работ|офис|проект|коллег/.test(t)) return 'work';
  if (/отношен|семь|партн|друз|общен|муж|жен/.test(t)) return 'relations';
  if (/оторва|лист|лент|залип|скролл/.test(t)) return 'stuck';
  return null;
}
export class Bot {
  constructor(store, api, { tz = 'Europe/Moscow', now = () => new Date() } = {}) { this.store = store; this.api = api; this.tz = tz; this.now = now; }
  async handle(update) {
    const cb = update.callback_query;
    const message = cb?.message ?? update.message;
    if (!message) return;
    if (cb?.id) {
      // The cosmetic spinner acknowledgment must not delay or prevent the answer.
      void this.api('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
    }
    const chat = message.chat;
    if (chat.type !== 'private') {
      await this.api('sendMessage', { chat_id: chat.id, text: 'Пожалуйста, откройте личный чат со мной: дневник и трекер доступны там.' }); return;
    }
    const user = this.store.user(chat.id);
    const send = async (text, reply_markup = markup([back])) => {
      const result = await this.api('sendMessage', { chat_id: chat.id, text, reply_markup });
      if (cb?.id && message.message_id && isNavigation(message.text)) {
        // Delete only after the new reply has been delivered. Old/removed messages
        // and cleanup failures must never cause the business action to repeat.
        void this.api('deleteMessage', { chat_id: chat.id, message_id: message.message_id }).catch(() => {});
      }
      return result;
    };
    const personal = () => send('Что мешает больше всего? Выберите ситуацию или опишите её одним предложением. Подбор по тексту работает по ключевым словам.', markup([...Object.entries(situations).map(([k, v]) => [btn(v[0], `personal:${k}`)]), back]));
    let action = cb?.data;
    const text = (cb ? '' : message.text ?? '').trim();
    const command = text.split(/\s/)[0].split('@')[0].toLowerCase();
    const commands = { '/start': 'start', '/menu': 'menu', '/help': 'help', '/diary': 'diary', '/tracker': 'tracker', '/today': 'today', '/plan': 'week', '/cancel': 'menu', '/delete_data': 'delete' };
    if (!action && commands[command]) action = commands[command];
    if (!action) action = topics.find(t => t[1] === text)?.[0];
    if (topics.some(t => t[0] === action)) action = `topic:${action}`;
    if (!action && text === topLabel) action = 'top';
    if (action) user.mode = null;
    if (action === 'start' || action === 'menu') return send(action === 'start' ? 'Привет! Помогу пользоваться телефоном осознаннее. Выберите, с чего начать.\n\n' + caveat : 'Выберите нужный раздел:', menu);
    if (action === 'help') return send('Выбирайте кнопки меню. /menu — меню, /today — план на день, /plan — план на неделю, /diary — дневник, /tracker — трекер, /cancel — отменить ввод, /delete_data — удалить свои записи.\n\nДневник и отметки хранятся на сервере бота до удаления. Не записывайте секреты и чужие личные данные.\n\n' + caveat, menu);
    if (action === 'about') return send(caveat + '\n\nДневник и трекер сохраняются на сервере бота. Удаление: /delete_data. Настройки телефона бот автоматически не меняет.');
    if (action?.startsWith('topic:') || action?.startsWith('detail:')) {
      const [kind, id] = action.split(':'); const topic = topics.find(t => t[0] === id);
      if (!topic) return send('Кнопка устарела. Выберите раздел:', menu);
      return send(topic[1] + '\n\n' + (kind === 'detail' ? numbered(topic[3]) : chooseVariant(user, id, [topic[2], ...shortVariants[id]])), markup([...(kind === 'topic' ? [[btn('📝 Пошаговый план', `detail:${id}`)], [btn('🔄 Другой совет', `topic:${id}`)]] : []), [btn('🎯 Совет под мою ситуацию', 'personal')], back]));
    }
    if (action === 'top') return send(top, markup([[btn('📅 План на 7 дней', 'week')], [btn('🎯 Совет под ситуацию', 'personal')], [btn('📊 Отметить результат', 'tracker')], back]));
    if (action === 'week') return send('План на 7 дней\n\n' + week.map((s, i) => `День ${i + 1}. ${s}`).join('\n\n'), markup([[btn('📊 Трекер', 'tracker')], back]));
    if (action === 'today') return send('Чеклист на 24 часа\n\n' + checklist.map(s => '☐ ' + s).join('\n\n'), markup([[btn('📊 Отметить час без телефона', 'tracker')], back]));
    if (action === 'personal') { user.mode = 'personal'; return personal(); }
    if (action?.startsWith('personal:') || action?.startsWith('more:')) {
      const [kind, key] = action.split(':'); const s = situations[key];
      if (!s) return personal();
      return send(s[0] + '\n\n' + numbered(s[kind === 'more' ? 2 : 1]), markup([[btn(kind === 'more' ? 'Вернуться к первым советам' : 'Хочу ещё 3 совета', `${kind === 'more' ? 'personal' : 'more'}:${key}`)], [btn('Другая ситуация', 'personal')], back]));
    }
    if (action === 'diary') return send('Дневник триггеров помогает заметить, когда рука тянется к телефону. Запишите время, что делали, мысль и замену.\n\nШаблон:\nВремя: ___ | До: ___ | Мысль: ___ | Вместо этого: ___\n\nЗаписи сохраняются на сервере бота. Удалить их: /delete_data.', markup([[btn('✍️ Добавить запись', 'entry')], [btn('Примеры заполнения', 'examples'), btn('Мои записи', 'entries')], [btn('Хочу трекер на неделю', 'tracker')], back]));
    if (action === 'examples') return send('Время: 11:15 | До: сложная задача | Мысль: скучно | Вместо этого: 5 минут разминки\n\nВремя: 16:00 | До: ждал автобус | Мысль: жду ответа | Вместо этого: аудиокнига\n\nВремя: 22:30 | До: лёг в кровать | Мысль: ещё одно видео | Вместо этого: бумажная книга', markup([[btn('✍️ Записать свой пример', 'entry')], back]));
    if (action === 'entry') { user.mode = 'entry'; return send('Отправьте запись одним сообщением (до 1500 символов):\nВремя: … | До: … | Мысль: … | Вместо этого: …\n\n/cancel — отмена.'); }
    if (action === 'entries') return send(user.diary.length ? 'Последние записи:\n\n' + user.diary.slice(-2).map(e => `${e.at.slice(0, 10)}\n${e.text}`).join('\n\n') : 'Записей пока нет.', markup([[btn('✍️ Добавить запись', 'entry')], [btn('📓 Дневник', 'diary')], back]));
    if (action === 'tracker' || action?.startsWith('mark:')) {
      const today = dayKey(this.now(), this.tz);
      if (action === 'mark:yes') user.days[today] = true;
      if (action === 'mark:no') delete user.days[today];
      return send(`Трекер: час без телефона\nЧасовой пояс: ${this.tz}\n\n` + dates(today).map(d => `${user.days[d] ? '✅' : '☐'} ${d}`).join('\n') + '\n\nОтмечайте результат сегодняшнего дня:', markup([[btn('✅ Сегодня получилось', 'mark:yes')], [btn('Снять отметку за сегодня', 'mark:no')], back]));
    }
    if (action === 'delete') return send('Удалить все ваши записи и отметки? Это действие нельзя отменить.', markup([[btn('Да, удалить мои данные', 'delete:confirm')], back]));
    if (action === 'delete:confirm') { delete this.store.data.users[chat.id]; return send('Ваши записи и отметки удалены.', menu); }
    if (user.mode === 'entry') {
      if (!text || text.length > 1500) return send('Нужен текст от 1 до 1500 символов. Попробуйте ещё раз или /cancel.');
      user.diary.push({ at: this.now().toISOString(), text }); user.diary = user.diary.slice(-100); user.mode = null;
      return send('Запись сохранена. Хранятся последние 100 записей.', markup([[btn('Мои записи', 'entries')], [btn('📊 Трекер', 'tracker')], back]));
    }
    if (user.mode === 'personal' && text) {
      const key = classify(text);
      if (key) return this.handle({ ...update, callback_query: { id: undefined, data: `personal:${key}`, message } });
      return personal();
    }
    return send('Выберите раздел меню. Для совета по тексту сначала нажмите «Индивидуальный совет».', menu);
  }
}
