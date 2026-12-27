import test from 'node:test';
import assert from 'node:assert/strict';
import { sealArchive,unsealArchive } from '../packages/learning-core/protected-archive.ts';
import { randomUUID } from 'node:crypto';

test('migration passwords stay local, archives use fresh nonces, wrong keys and damaged files are rejected',async()=>{
  const record={format:'wordquest.review.v1',nickname:'测试小满',count:5100,words:'A'.repeat(95200)};
  const password=randomUUID();
  const a=await sealArchive(record,password), b=await sealArchive(record,password);
  assert.notEqual(a.iv,b.iv);assert.notEqual(a.salt,b.salt);assert.notEqual(a.data,b.data);
  const text=JSON.stringify(a);
  assert(!text.includes(record.nickname));assert(!text.includes(password));assert(text.length<136000);
  assert.deepEqual(JSON.parse(await unsealArchive(text,password)),record);
  await assert.rejects(unsealArchive(text,randomUUID()));
  await assert.rejects(unsealArchive(JSON.stringify({...a,data:b.data}),password));
  await assert.rejects(unsealArchive(JSON.stringify({...a,data:'A'.repeat(140000)}),password));
  await assert.rejects(sealArchive(record,'short'));
});
