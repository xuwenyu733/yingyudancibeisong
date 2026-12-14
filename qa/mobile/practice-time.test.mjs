import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPracticeTimer, practiceSeconds } from '../../packages/learning-core/practice-time.ts';

test('two foreground intervals survive a long background break without counting it', () => {
  let now = 10;
  const timer = createPracticeTimer(() => now), a = {};
  timer.mark(a);
  now += 8500;
  timer.mark(a, false);
  now += 3600000;
  timer.mark(a);
  now += 2750;
  timer.mark(a);
  assert.equal(practiceSeconds(a), 11);
  a.waitingForSync = true;
  now += 86400000;
  timer.mark(a);
  assert.equal(practiceSeconds(a), 11);
});

test('switching children, reloading, losing a clock tick and resuming do not create time', () => {
  let now = 500;
  const timer = createPracticeTimer(() => now);
  const a = {}, b = {};
  timer.mark(a);
  now += 750000;
  timer.mark(a);
  assert.equal(practiceSeconds(a), 60);
  now += 1800;
  timer.mark(b);
  assert.equal(practiceSeconds(b), 0);
  now += 3200;
  timer.mark(b, false);
  assert.equal(practiceSeconds(b), 3);
  now += 7200000;
  const restored = structuredClone(a);
  timer.mark(restored);
  now -= 3000;
  timer.mark(restored);
  assert.equal(practiceSeconds(restored), 60);
  now += 1100;
  timer.mark(restored);
  assert.equal(practiceSeconds(restored), 61);
  for (const invalid of [NaN, -10, '999999', Infinity]) assert.equal(practiceSeconds({activeMilliseconds:invalid}), 0);
});
