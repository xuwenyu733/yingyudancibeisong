import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acknowledgedRoomRewards } from '../../uniapp-English/src/utils/room-entry-contract.ts';

test('room receipt identifies successful rewards when a mixed batch only partly syncs', async () => {
  const ids = ['study:child:first','study:child:second','study:child:last'];
  const pending = ids.map(eventId => ({eventId,learned:1,reviewed:0}));
  pending.push({eventId:ids[0],learned:1,reviewed:0});
  const original = globalThis.location;
  try {
    globalThis.location = { search:'?' + new URLSearchParams({pending:JSON.stringify(pending)}) };
    const { applyPendingCredits } = await import('../../pet-house/source-connected/host-credits.mjs');
    const attempted = [];
    const summary = await applyPendingCredits({ async creditLearning({eventId}) {
      attempted.push(eventId);
      if (eventId === ids[1]) throw new Error('simulated connection loss');
      return {ok:true,code:eventId === ids[2] ? 'ALREADY_CLAIMED' : 'APPLIED'};
    } });
    assert.deepEqual(attempted,ids);
    assert.deepEqual(summary,{applied:2,failed:1,earnedHint:10,eventIds:[ids[0],ids[2]]});
    assert.deepEqual(acknowledgedRoomRewards(ids,summary),[ids[0],ids[2]]);
  } finally {
    if (original === undefined) delete globalThis.location;
    else globalThis.location = original;
  }
});

test('a delayed same-size receipt never removes a different batch of rewards', () => {
  assert.deepEqual(acknowledgedRoomRewards(['study:child:new'],{
    applied:1, failed:0, eventIds:['study:child:old'],
  }),[]);
});

test('a count-only receipt from an old room preserves local rewards for a safe retry', () => {
  assert.deepEqual(acknowledgedRoomRewards(['study:child:queued'],{applied:1,failed:0}),[]);
});
