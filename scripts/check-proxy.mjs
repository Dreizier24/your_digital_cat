import 'dotenv/config';
import { createTransport } from '../src/proxy.mjs';
import { createApi } from '../src/api.mjs';
try {
  const transport = createTransport();
  const me = await createApi(process.env.BOT_TOKEN, transport.request)('getMe');
  console.log(`PROXY VERIFIED: @${me.username}; ${transport.mode}`);
} catch (e) { console.error(e.message); process.exitCode = 1; }
