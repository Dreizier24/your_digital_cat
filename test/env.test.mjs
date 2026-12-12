import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('Node 18 launch scripts load .env without unsupported command-line flags', () => {
  const pkg=JSON.parse(readFileSync('package.json','utf8'));
  assert.equal(pkg.engines.node,'>=18.20.0');
  assert.equal(pkg.scripts.start,'node src/main.mjs');
  assert.equal(pkg.scripts['proxy:check'],'node scripts/check-proxy.mjs');
  for(const name of ['src/main.mjs','scripts/check-proxy.mjs']){
    assert.ok(readFileSync(name,'utf8').startsWith("import 'dotenv/config';"));
  }
});

test('dotenv loads file settings while preserving service-provided overrides', () => {
  const dir=mkdtempSync(join(tmpdir(),'phone-env-test-'));
  const file=join(dir,'.env');
  writeFileSync(file,'PHONE_BOT_FIXTURE="from file"\nPHONE_BOT_OVERRIDE=from-file\n');
  try{
    const child=spawnSync(process.execPath,['--input-type=module','-e',
      "import 'dotenv/config'; console.log(JSON.stringify({loaded:process.env.PHONE_BOT_FIXTURE,override:process.env.PHONE_BOT_OVERRIDE}));"
    ],{encoding:'utf8',env:{...process.env,DOTENV_CONFIG_PATH:file,PHONE_BOT_OVERRIDE:'from-service'}});
    assert.equal(child.status,0,child.stderr);
    assert.deepEqual(JSON.parse(child.stdout),{loaded:'from file',override:'from-service'});
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('an empty supplied token prevents accidental live startup even with a populated .env', () => {
  const child=spawnSync(process.execPath,['src/main.mjs'],{
    encoding:'utf8',timeout:5000,env:{...process.env,BOT_TOKEN:''}
  });
  assert.equal(child.status,1);assert.match(child.stderr,/BOT_TOKEN/);
  assert.ok(!child.stdout.includes('запущен'));
});
