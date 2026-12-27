import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createChildRequestTracker } from '../../packages/learning-core/child-creation-request.ts';

const form = { nickname:'待保存的孩子', grade:2, textbookId:'garden', newWordsPerDay:10 };
test('a pacing choice survives retries and a pre-upgrade pending request is reused', () => {
  const {make}=fixture();
  const prior=make().start('family-old',form);
  const paced={...form,paceWithReviews:true};
  assert.equal(make().start('family-old',paced),prior);
  const current=make().start('family-new',paced);
  assert.equal(make().start('family-new',paced),current);
  assert.notEqual(make().start('family-new',{...form,paceWithReviews:false}),current);
});
function fixture() {
  const storage = new Map();
  const make = () => createChildRequestTracker({
    read:key => storage.get(key) ?? null,
    write:(key,value) => storage.set(key,value),
    remove:key => storage.delete(key),
  });
  return {storage,make};
}

test('profile form retry reuses its identifier across reloads without keeping a clear nickname', () => {
  const {storage,make} = fixture();
  const id = make().start('family-a',form);
  assert.match(id,/^[0-9a-f-]{14}4[0-9a-f-]{21}$/);
  assert.equal(make().start('family-a',form),id);
  assert(![...storage.values()].join('').includes(form.nickname));
});

test('different families and intentionally edited forms get independent identifiers', () => {
  const {make} = fixture();
  const tracker = make();
  const a = tracker.start('family-a',form);
  assert.notEqual(tracker.start('family-b',form),a);
  assert.notEqual(tracker.start('family-a',{...form,grade:3}),a);
});

test('a late success only clears the original identifier, leaving another unfinished form intact', () => {
  const {make} = fixture();
  const tracker = make();
  const old = tracker.start('family-a',form);
  const edited = {...form,grade:3};
  const current = tracker.start('family-a',edited);
  tracker.confirmed('family-a',old);
  assert.equal(make().start('family-a',edited),current);
  tracker.confirmed('family-a',current);
  assert.notEqual(make().start('family-a',edited),current);
});
