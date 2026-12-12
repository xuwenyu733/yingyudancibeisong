import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { createVisitNotices } from './visit-notices.mjs';
import { createEconomicAuthority } from './economic-authority.mjs';
import { roomLearningKey } from './room-entry-service.mjs';
import { fileURLToPath } from 'node:url';

test('real visit socket isolates accounts, merges notices, expires and revokes single-use credentials', {timeout:6000}, async t=>{
  const server=createServer();
  let time=0;
  const notices=createVisitNotices({now:()=>time});
  notices.attach(server);
  t.after(()=>{notices.close(); server.close();});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const open=async(protocol,from=origin)=>{
    const client=new WebSocket('ws://127.0.0.1:'+server.address().port+'/api/v1/social/updates',protocol,{origin:from});
    await once(client,'open');
    return client;
  };
  const key=notices.issue('a',origin).protocol;
  await assert.rejects(open(key,'https://other.invalid'));
  const a=await open(key);
  await assert.rejects(open(key));
  const b=await open(notices.issue('b',origin).protocol);
  const seen=[];
  a.on('message',msg=>seen.push(['a',String(msg)]));
  b.on('message',msg=>seen.push(['b',String(msg)]));
  notices.wake('a');notices.wake('a');
  await once(a,'message');
  await delay(95);
  assert.deepEqual(seen,[['a','refresh']]);
  const expired=notices.issue('a',origin).protocol;
  time=10001;
  await assert.rejects(open(expired));
  const gone=once(a,'close');
  notices.drop('a');
  await gone;
  const next=once(b,'message');
  notices.wake('b');
  await next;
  assert.deepEqual(seen.at(-1),['b','refresh']);
});

test('a slow wallet cannot post after entry, a subsequent valid fetch works, and identity checks stay strict', async()=>{
  let mode='late';
  const api='http://127.0.0.1:3010/api';
  const authority=await createEconomicAuthority({},{
    sourceRoot:fileURLToPath(new URL('../../source-connected/',import.meta.url)),
    learningFetcher:async()=>({ok:true,json:async()=>{
      if(mode==='late')await delay(40);
      return {childId:mode==='wrong'?'B':'A',ledger:[]};
    }})
  });
  const run=budgetMs=>authority.syncLearning(roomLearningKey(api,'A'),'Bearer '+'x'.repeat(36),'A',{budgetMs});
  assert.deepEqual(await run(5),{ok:true,credited:0,pending:true});
  mode='ok';
  assert.deepEqual(await run(1000),{ok:true,credited:0});
  mode='wrong';
  await assert.rejects(run(1000),{code:'LEARNING_UNVERIFIED'});
});
