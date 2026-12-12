// This command intentionally does not load .env or send a Bot API token.
import { PublicProxyPool } from '../src/proxy.mjs';
const pool = new PublicProxyPool({ dir: process.env.PROXY_CACHE_DIR || './data' });
try {
  const active = await pool.select();
  console.log(`PUBLIC PROXY TLS VERIFIED (no token): ${active.url}`);
  active.request.close?.();
} catch (e) { console.error(e.message); process.exitCode = 1; }
