import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spellingRecall } from '../packages/learning-core/spelling-recall.ts';

const read = file => JSON.parse(readFileSync(new URL('../backend-English/src/data/' + file, import.meta.url), 'utf8'));
const books = read('pep-v1.json').flatMap(book => book.units.flatMap(unit =>
  unit.words.map(([spelling, meaning]) => ({ spelling, meaning }))));
const themes = read('lesson-speech-v1.json').map(([, spelling, meaning]) => ({ spelling, meaning }));
const corpus = [...books, ...themes];
const get = spelling => spellingRecall(corpus.find(word => word.spelling === spelling));

test('the surrounding letters and the feedback identify the printed feature on this card', () => {
  for (const [spelling, kind, before, missing, after, hint] of [
    ['water', '词尾字母', 'wat', 'er', '', /最后 2 个字母.*e、r/],
    ['seed', '双写字母', 's', 'ee', 'd', /第 2 和第 3 个字母都是 e/],
    ['leaf', '元音字母组合', 'l', 'ea', 'f', /第 2 个字母.*e、a/],
    ['apple', '双写字母', 'a', 'pp', 'le', /第 2 和第 3 个字母都是 p/],
    ['decision', '词尾字母', 'deci', 'sion', '', /s、i、o、n/],
    ['action', '词尾字母', 'ac', 'tion', '', /t、i、o、n/],
    ['kindness', '词尾字母', 'kind', 'ness', '', /n、e、s、s/],
    ['night', '字母组合', 'n', 'igh', 't', /i、g、h/],
    ['boy', '字母组合', 'b', 'oy', '', /o、y/],
    ['cat', '元音字母', 'c', 'a', 't', /第 2 个字母是 a/],
    ['hi', '字母顺序', 'h', 'i', '', /第二个是 i/],
    ['mm', '字母顺序', 'm', 'm', '', /第二个是 m/],
    ['WHO', '大小写', 'WH', 'O', '', /都大写/],
    ['China', '大小写', '', 'C', 'hina', /大写 C/],
    ['WildAid', '大小写', 'Wild', 'A', 'id', /第 5 个字母是大写 A/],
    ['look forward to', '词间空格', 'look', ' ', 'forward to', /「look」和「forward」之间留一个空格/],
    ['T-shirt', '连字符', 'T', '-', 'shirt', /T 和 s 之间有一个连字符/],
    ["Mother's Day", '撇号', 'Mother', "'", 's Day', /r 和 s 之间有一个撇号/],
  ]) {
    const result = get(spelling);
    assert.ok(result, spelling);
    assert.deepEqual([result.kind, result.before, result.missing, result.after],
      [kind, before, missing, after], spelling);
    assert.match(result.tip, hint, spelling);
  }
  assert.notEqual(get('who').kind, '大小写');
  for (const s of ['internet', 'Internet']) assert.notEqual(get(s).kind, '大小写');
});

test('no normalization, invented answers or questions on unsuitable cards', () => {
  for (const spelling of ['I', 'a', '', '  ', ' book', 'a  book', 'book ', 'book\n', 'a\tb',
    'book/book', 'I. M. Pei', 'too … to …', 'Voyager 1', 'Türkiye', 'a--b', "'hi", 'abc-',
    'abc123', '中文', '字母 A', '<b>cat</b>', 'a'.repeat(49), null, 12]) {
    assert.equal(spellingRecall({ spelling, meaning: '词义' }), null, String(spelling));
  }
  for (const input of [undefined, null, {}, { spelling: 'apple' }, { spelling: 'apple', meaning: ' ' }]) {
    assert.equal(spellingRecall(input), null);
  }
  const original = Object.freeze({ spelling: 'action', meaning: '行动' });
  const copy = spellingRecall(original);
  copy.options.length = 0;
  assert.deepEqual(spellingRecall(original), get('action'));
});

test('another printed form with the same Chinese gloss cannot also answer the question', () => {
  const byMeaning = new Map();
  for (const { spelling, meaning } of corpus) {
    if (!byMeaning.has(meaning)) byMeaning.set(meaning, new Set());
    byMeaning.get(meaning).add(spelling);
  }
  for (const word of corpus) {
    const card = spellingRecall(word);
    if (!card) continue;
    const { before, after, options } = card;
    const matching = [...byMeaning.get(word.meaning)].filter(s =>
      s.startsWith(before) && s.endsWith(after) &&
      options.includes(s.slice(before.length, s.length - after.length)));
    assert.deepEqual(matching, [word.spelling], word.meaning);
  }
  assert.ok(!get('advice').options.includes('se'));
  assert.ok(!get('advise').options.includes('ce'));
});

test('each supported textbook and theme entry has exactly one literal answer and only attested fragments', t => {
  const fragments = new Set();
  for (const { spelling } of corpus) {
    for (let i = 0; i < spelling.length; i++) {
      for (let n = 1; n <= 4 && i + n <= spelling.length; n++) fragments.add(spelling.slice(i, i + n));
    }
  }
  const cards = new Map();
  const positions = new Map();
  for (const word of corpus) {
    const s = word.spelling;
    const card = spellingRecall(word);
    if (!card) {
      assert.ok(s.length === 1 || /[^a-zA-Z '-]/.test(s), 'unexpected skipped spelling ' + s);
      continue;
    }
    const { kind, before, missing, after, tip, options } = card;
    assert.equal(before + missing + after, s);
    assert.ok(before || after, s);
    assert.ok(options.length >= 2 && options.length <= 4, s);
    assert.equal(new Set(options).size, options.length, s);
    assert.deepEqual(options.filter(piece => piece === missing), [missing], s);
    for (const piece of options) {
      assert.match(piece, /^(?:[A-Za-z]{1,4}|[ '-])$/, s);
      assert.ok(fragments.has(piece), 'unattested fragment ' + piece);
    }
    assert.ok(tip.length <= 48 && /[\u4e00-\u9fff]/.test(tip), s);
    assert.doesNotMatch(tip, /音节|发音|读作|读成|词根|词缀/);
    if (kind === '元音字母组合') assert.match(missing, /^[aeiou]{2}$/);
    if (kind === '双写字母') assert.match(missing, /^([a-z])\1$/);
    if (kind === '词尾字母') assert.equal(after, '', s);
    if (kind === '大小写') assert.match(missing, /^[A-Z]$/);
    if (cards.has(s)) assert.deepEqual(card, cards.get(s), 'same printed form changed on another card');
    else {
      cards.set(s, card);
      if (!positions.has(kind)) positions.set(kind, new Set());
      positions.get(kind).add(options.indexOf(missing));
    }
  }
  assert.equal(positions.size, 10);
  for (const [kind, slots] of positions) assert.ok(slots.size >= 2, 'fixed answer position for ' + kind);
  const count = words => [words.length, new Set(words.map(w => w.spelling)).size,
    new Set(words.map(w => JSON.stringify([w.spelling, w.meaning]))).size];
  for (const [name, words, total, supported] of [
    ['教材', books, [4796, 3628, 3934], [4767, 3601, 3907]],
    ['主题', themes, [254, 245, 247], [253, 244, 246]],
    ['合并', corpus, [5050, 3645, 3994], [5020, 3618, 3967]],
  ]) {
    assert.deepEqual(count(words), total);
    assert.deepEqual(count(words.filter(w => cards.has(w.spelling))), supported);
    t.diagnostic(name + ' 条目、不同拼写、拼写与词义组合 ' + supported.map((v, i) => v + '/' + total[i]).join('，'));
  }
});
