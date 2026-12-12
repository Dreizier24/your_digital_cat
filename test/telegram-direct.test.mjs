import test from 'node:test';
import assert from 'node:assert/strict';
import { telegramDirect } from '../src/telegram-direct.mjs';
import { createTransport } from '../src/proxy.mjs';
test('the direct Telegram transport preserves HTTPS hostname and certificate verification',async()=>{
 let captured;
 const direct=telegramDirect('149.154.167.220',async(url,options)=>{captured={url,options};return {ok:true};});
 try {
  await direct.request('https://api.telegram.org/bot0:probe/getMe',{method:'POST'});
  assert.equal(new URL(captured.url).hostname,'api.telegram.org');
  assert.equal(captured.options.redirect,'error');
  assert.notEqual(captured.options.agent.options.rejectUnauthorized,false);
  const answer=await new Promise((resolve,reject)=>captured.options.agent.options.lookup('api.telegram.org',{},(e,address,family)=>e?reject(e):resolve({address,family})));
  assert.deepEqual(answer,{address:'149.154.167.220',family:4});
  assert.throws(()=>direct.request('https://unrelated.invalid/'),/only https/);
  assert.throws(()=>direct.request('http://api.telegram.org/'),/only https/);
 }finally{direct.request.close();}
});
test('private or malformed addresses are not accepted as a Telegram API override',()=>{
 for(const ip of ['127.0.0.1','10.0.0.1','192.168.1.1','169.254.169.254','100.64.0.1','::1','bad']) {
  assert.throws(()=>telegramDirect(ip),/публичный IPv4/);
 }
});
test('API IP override is scoped to direct mode and its request can be closed',()=>{
 const direct=createTransport({TELEGRAM_API_IPV4:'149.154.167.220'});
 assert.match(direct.mode,/резервный IPv4/);direct.request.close();
 assert.equal(createTransport({}).mode,'прямое подключение');
});
