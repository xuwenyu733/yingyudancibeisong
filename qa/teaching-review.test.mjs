import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contrast, contrastQuestion, targetMeaning } from '../packages/learning-core/sense-review.ts';
const read = (n) =>
  JSON.parse(readFileSync(new URL('../backend-English/src/data/' + n + '.json', import.meta.url), 'utf8'));
const list = read('pep-scenes-v1');
const entry = (spelling) => ({
  id: 'pep-g1',
  spelling,
  meaning: list.find((r) => r[0] === spelling)?.[1] || '',
});
test('lesson contrasts remain optional, preserve standard prompts, and distinguish the contextual sense', () => {
  for (const key of [
    'everyone',
    'everybody',
    'fireman',
    'for this reason',
    'sick',
    'happen',
    'look forward to',
    'except',
    'arrive',
    'Mary',
    'Marie',
    'USA',
    'UK',
    'metro',
    'little',
    'few',
    'lie',
    'pepper',
    'congratulation',
    'internet',
    'Internet',
    'ruler',
  ]) {
    assert.ok(entry(key).meaning, key);
    assert.ok(contrast(entry(key)), key);
    assert.equal(contrast({ ...entry(key), id: 'custom' }), '');
  }
  assert.equal(
    targetMeaning({ ...entry('ruler'), meaning: '统治者；尺子' }, 'Use a _____ to draw a straight line.'),
    '尺子',
  );
  assert.equal(targetMeaning(entry('pepper'), 'A little salt and _____.'), '胡椒');
  for (const [w, ans] of [
    ['lie', 'lay'],
    ['few', 'few'],
    ['little', 'a little water'],
    ['expect', 'see'],
    ['look forward to', 'seeing'],
    ['pepper', 'peppers'],
  ]) {
    const q = contrastQuestion(entry(w));
    assert.equal(q.answer, ans);
    assert.equal(q.options.filter((o) => o === ans).length, 1);
  }
});
test('shared recordings and Mandarin spelling hints do not create a false sound contrast', () => {
  const cues = read('pep-usage-v1');
  const byWord = new Map(list.map(([spelling, , , , clip]) => [spelling, clip]));
  for (const group of [
    'two to too',
    'flower flour',
    'weather whether',
    'doctor Dr',
    'kilogram kilogramme kg',
    'practise practice',
    'dialogue dialog',
  ]) {
    const words = group.split(' ');
    assert.equal(new Set(words.map((w) => byWord.get(w))).size, 1);
    for (const word of words) assert.match(contrast(entry(word)), /共用/);
  }
  for (const w of [
    'Anne',
    'Annie',
    'Mary',
    'Marie',
    'everyone',
    'everybody',
    'metro',
    'underground',
    'subway',
  ]) {
    assert.match(cues.find((x) => x[0] === w)[2], /字母|地铁/);
  }
});
