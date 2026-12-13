// npm --prefix backend-English run build && node qa/replay-review.mjs
// Compare an older build with --dist=/path/to/dist --observe. No real child
// or private account is opened. This measures prompt coverage, not retention.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const provided = process.argv.find(arg => arg.startsWith('--dist='));
const lib = provided ? resolve(provided.slice(7)) : fileURLToPath(new URL('../backend-English/dist', import.meta.url));
const books = require(join(lib, 'data/pep-v1.json'));
const { toPublicWord } = require(join(lib, 'common/word.js'));
const { shanghaiDate } = require(join(lib, 'common/day.js'));
const { chooseExercises } = require(join(lib, 'study/exercise-plan.js'));
const { updateSkill, reviewEvidence } = require(join(lib, 'study/learning-evidence.js'));
const { applyRating } = require(join(lib, 'study/srs.js'));

function replay(grade, word, position, offline = false, mistakes = false) {
  const prompts = [], states = new Map(), recent = [];
  let time = new Date('2026-01-01T02:00:00Z'), schedule = null;
  for (let n = 0; n < (mistakes ? 12 : 6); n++) {
    const task = { ...word, queueKind: n ? 'review' : 'new', box: schedule?.box ?? 0,
      nextReviewAt: schedule?.nextReviewAt.toISOString() ?? null };
    // Keep introduction slots identical to the baseline, including grades
    // where a real session now takes fewer than ten at a time.
    const packet = Array(1 + (n ? 0 : position % 10)).fill(task);
    const history = [...states.values()];
    const q = chooseExercises(grade, packet, history, shanghaiDate(time), new Map([[word.id, recent.slice(0, 3)]])).at(-1);
    const fallback = offline && q.exercise === 'listen';
    const skill = fallback ? 'meaning' : q.skill;
    const guided = q.exercise === 'spell' || q.exercise === 'tiles';
    const helped = guided || !!q.showSpellingHint || fallback;
    const previous = states.get(skill);
    const correct = !mistakes || (mistakes !== 'all' && mistakes !== skill);
    recent.unshift({ exercise: q.exercise, skill, correct, readingFallback: fallback, assisted: helped });
    const row = {
      wordId: word.id, skill, attempts: (previous?.attempts ?? 0) + 1,
      lastError: !correct ? skill : fallback ? 'audio-text' : helped ? 'guided' : null,
      ...updateSkill(previous, correct, helped, time),
    };
    const proof = reviewEvidence?.(history, skill, row, guided);
    schedule = applyRating(schedule, !correct ? 1 : helped ? 2 : 3, time, proof && { ...proof, readInstead: fallback && correct });
    assert.ok(schedule.nextReviewAt > time);
    time = schedule.nextReviewAt;
    states.set(skill, row);
    prompts.push(mistakes ? skill : q.exercise);
  }
  return prompts;
}

const stats = { total:0, singleFormat:0, written:0, writtenByThird:0, listening:0, context:0, examples:0, bilingual:0, localAudioPairs:0 };
const produces = format => ['write', 'context', 'dictation'].includes(format);
const pad = (n,w) => String(n).padStart(w,'0');
for (const book of books) {
  for (const [u, unit] of book.units.entries()) {
    const unitId = book.id + '-u' + pad(u+1,2);
    for (const [index,[spelling,meaning,phonetic,example = '']] of unit.words.entries()) {
      const id = unitId + '-w' + pad(index+1,3);
      const word = toPublicWord({ id, unitId, spelling, meaning, phonetic, example });
      const path = replay(book.grade,word,index);
      stats.total++;
      if (new Set(path).size === 1) stats.singleFormat++;
      if (path.some(produces)) stats.written++;
      if (path.slice(0,3).some(produces)) stats.writtenByThird++;
      if (path.includes('listen')) stats.listening++;
      if (path.includes('context')) stats.context++;
      if (word.example) stats.examples++;
      if (word.example && word.exampleZh) stats.bilingual++;
      if ([word.audioUrl, word.exampleAudioUrl].every(url => /^pronunciation\/[0-9a-f]{24}\.mp3$/.test(url))) stats.localAudioPairs++;
      if (!provided || !process.argv.includes('--observe')) {
        const silent = replay(book.grade,word,index,true);
        assert.ok(silent.some(produces), 'No production with unavailable audio for '+id);
        assert.ok(!silent.some((p,i) => p==='listen' && silent.slice(Math.max(0,i-3),i).includes('listen')),
          'Repeated unavailable audio for '+id);
      }
    }
  }
}
console.log(JSON.stringify(stats,null,2));
if (!process.argv.includes('--observe')) {
  // A wrong first answer must be revisited, without trapping the child
  // in the same format for every future session.
  const sample = { id:'case', spelling:'water', meaning:'水', example:'I drink water.' };
  for (const grade of [1, 3, 6, 7, 9]) {
    const skills = ['meaning','listening','spelling', ...(grade >= 3 ? ['context'] : [])];
    for (const skill of [...skills,'all']) {
      const path = replay(grade, sample, 0, false, skill);
      assert.ok(!path.some((x,i) => x === path[i-1] && x === path[i-2]), 'Unbroken drill: ' + path);
      assert.ok(skills.every(s => path.includes(s)), 'Other skills went missing: ' + path);
      if (skill !== 'all') assert.ok(path.filter(x => x === skill).length >= 2, 'Failed to revisit '+skill);
    }
  }
  assert.equal(stats.total,4796);
  assert.equal(stats.singleFormat,0);
  assert.equal(stats.bilingual,stats.total);
  assert.equal(stats.localAudioPairs,stats.total);
  assert.ok(stats.context >= 4400);
  assert.equal(stats.written,stats.total);
  assert.equal(stats.listening,stats.total);
  assert.ok(stats.writtenByThird / stats.total >= 0.95);
}
