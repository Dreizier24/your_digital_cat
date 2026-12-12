export class TelegramError extends Error {
  constructor(code, retryAfter) { super(`Telegram API: код ${code}`); this.code = code; this.retryAfter = retryAfter; }
}
export function createApi(token, request = fetch, { onTiming = () => {}, timeoutMs } = {}) {
  return async (method, body = {}) => {
    const started = performance.now(); let ok = false;
    try {
    let response;
    const deadline = timeoutMs ?? (method === 'getUpdates' ? 35000 : ['answerCallbackQuery', 'deleteMessage'].includes(method) ? 2500 : 8000);
    try {
      // Proxy discovery has its own bounded timeout. Start the API deadline only
      // after discovery; otherwise a newly found proxy gets an already-aborted call.
      await request.prepare?.();
      response = await request(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(deadline) });
    }
    catch { throw new Error('Telegram недоступен: ошибка сети или таймаут.'); }
    let data;
    try { data = await response.json(); } catch { throw new Error('Telegram вернул некорректный ответ.'); }
    if (!data.ok) throw new TelegramError(data.error_code ?? response.status, data.parameters?.retry_after);
    ok = true; return data.result;
    } finally { onTiming({ method, ms: Math.round(performance.now() - started), ok }); }
  };
}
