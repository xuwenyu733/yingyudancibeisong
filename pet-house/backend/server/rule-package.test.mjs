import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtemp, appendFile, rm, readdir, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {buildRules,resolveRuleRoot} from './rule-package.mjs';

test('runtime loads a complete server-owned rule graph and fails closed on drift', async t=>{
  const dir=await mkdtemp(join(tmpdir(),'wq-rules-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  assert.ok(await buildRules(dir)>=10);
  assert.equal(await resolveRuleRoot(dir),dir);
  const manifest=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'));
  const server=new URL('./',import.meta.url);
  for (const file of await readdir(server)) {
    if (!file.endsWith('.mjs') || file.endsWith('.test.mjs')) continue;
    const code=await readFile(new URL(file,server),'utf8');
    for (const [,name] of code.matchAll(/['"]([a-z0-9-]+\.m?js)['"]/g))
      assert.ok(manifest[name], file+' requires '+name);
  }
  await appendFile(join(dir,'inventory-key.mjs'),'// changed');
  await assert.rejects(resolveRuleRoot(dir),error=>error.message.includes('不完整')&&error.message.includes('inventory-key.mjs')&&!error.message.includes(dir));
});
