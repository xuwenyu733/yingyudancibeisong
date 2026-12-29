import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { withPrivateCapture } from './backup.mjs';

test('an incomplete capture cleans all other files without recursively deleting unknown contents',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'wq-cleanup-')));
  let capture;
  const original=new Error('fixture failure');
  const run=work=>withPrivateCapture(root,async(dir,config)=>{
    capture=dir;
    assert.equal(dirname(dir),root);
    await writeFile(config,'synthetic configuration');
    await writeFile(join(dir,'room.sql'),'synthetic room');
    await writeFile(join(dir,'learning.db-wal'),'synthetic WAL');
    return work(dir);
  });
  t.after(async()=>{await rmdir(root)});
  assert.equal(await run(async()=>42),42);
  await assert.rejects(run(()=>{throw original}),e=>e===original);
  assert.deepEqual(await readdir(root),[]);
  await assert.rejects(run(async dir=>{
    await mkdir(join(dir,'learning.db'));
    await writeFile(join(dir,'keep.txt'),'unowned');
    throw original;
  }),e=>e.code==='WQ_CAPTURE_CLEANUP' && e.errors.includes(original) && !e.message.includes('fixture'));
  assert.deepEqual((await readdir(capture)).sort(),['keep.txt','learning.db']);
  assert.equal(await readFile(join(capture,'keep.txt'),'utf8'),'unowned');
  await unlink(join(capture,'keep.txt'));
  await rmdir(join(capture,'learning.db'));
  await rmdir(capture);
});
