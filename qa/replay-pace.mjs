// Use the same calendar, answer rule and review cap. The new-word volume
// can differ. This models due work, not how much a real child remembers.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const provided = process.argv.find(arg => arg.startsWith('--dist='));
const dist = provided ? resolve(provided.slice(7)) : fileURLToPath(new URL('../backend-English/dist', import.meta.url));
const books = require(join(dist, 'data/pep-v1.json'));
const { toPublicWord } = require(join(dist, 'common/word.js'));
const { shanghaiDate } = require(join(dist, 'common/day.js'));
const { chooseExercises } = require(join(dist, 'study/exercise-plan.js'));
const { updateSkill, reviewEvidence } = require(join(dist, 'study/learning-evidence.js'));
const { applyRating } = require(join(dist, 'study/srs.js'));
const { capacityForNewWords, dailyRecommendation } = require(join(dist, 'study/review-pace.js'));

const dayMs = 86_400_000, reviewLimit = 40;
const digits = (value, width) => String(value).padStart(width, '0');
function catalog(id) {
  const book = books.find(item => item.id === id);
  return book.units.flatMap(({ words }, u) => words.map(([spelling, meaning, phonetic, example = ''], index) => {
    const unitId = id + '-u' + digits(u + 1, 2);
    const word = toPublicWord({ id:unitId + '-w' + digits(index + 1, 3), unitId, spelling, meaning, phonetic, example });
    return { word, history:new Map(), recent:[], schedule:null, attempts:0, position:u * 1000 + index };
  }));
}

function practice(grade, batch, date, misses) {
  const tasks = batch.map(({ word, schedule }) => ({
    ...word, queueKind:schedule ? 'review' : 'new', box:schedule?.box ?? 0,
    nextReviewAt:schedule?.nextReviewAt.toISOString() ?? null,
  }));
  const outcomes = batch.flatMap(row => [...row.history.values()]);
  const recent = new Map(batch.map(row => [row.word.id, row.recent]));
  const questions = chooseExercises(grade, tasks, outcomes, shanghaiDate(date), recent);
  for (const [i, row] of batch.entries()) {
    const { exercise, skill, showSpellingHint } = questions[i];
    // The same (word, visit) is missed in both runs. A missed word also
    // gets an in-session correction, which never changes this first answer.
    const correct = !misses || (row.position + row.attempts * 3) % 7 !== 0;
    const guided = exercise === 'spell' || exercise === 'tiles';
    const assisted = guided || !!showSpellingHint;
    const prior = row.history.get(skill);
    const evidence = {
      skill, wordId:row.word.id, attempts:(prior?.attempts ?? 0) + 1,
      lastError:!correct ? skill : assisted ? 'guided' : null,
      ...updateSkill(prior, correct, assisted, date),
    };
    const proof = reviewEvidence([...row.history.values()], skill, evidence, guided);
    row.schedule = applyRating(row.schedule, !correct ? 1 : assisted ? 2 : 3, date, proof);
    row.history.set(skill, evidence);
    row.recent = [{ exercise, skill, correct, assisted, readingFallback:false }, ...row.recent.slice(0, 2)];
    row.attempts++;
  }
}

function simulate(bookId, limit, enabled, misses, rhythm='fixed') {
  const items = catalog(bookId), grade = books.find(book => book.id === bookId).grade;
  const result = { bookId, limit, enabled, misses, rhythm, skipped:0, delayed:0, splitDays:0, peakDue:0, maxBacklog:0, maxLateDays:0,
    daysWithCarry:0, introducedBy30:0, introducedBy90:0, allIntroducedDay:null };
  let introduced = 0;
  for (let day = 1; day <= 90; day++) {
    const weekend=[0,6].includes(new Date(Date.UTC(2026,0,day)).getUTCDay());
    const now = new Date(Date.UTC(2026,0,day,rhythm==='weekend'&&weekend?13:rhythm==='split'?0:10));
    const pause=rhythm==='absence'&&[5,6,7].includes(day%14);
    const late=rhythm==='deferred'&&day%9===0;
    const submitted=late?new Date(+now+dayMs):now;
    const evening=rhythm==='split'?new Date(+now+11*3600000):submitted;
    if(late)result.delayed++;
    if(rhythm==='split')result.splitDays++;
    const due = items.filter(row => row.schedule && row.schedule.nextReviewAt <= now)
      .sort((a, b) => a.schedule.nextReviewAt - b.schedule.nextReviewAt ||
        a.schedule.box - b.schedule.box || a.word.id.localeCompare(b.word.id));
    result.peakDue = Math.max(result.peakDue, due.length);
    result.maxBacklog = Math.max(result.maxBacklog, due.length - reviewLimit);
    if (due.length > reviewLimit) result.daysWithCarry++;
    if (due.length) result.maxLateDays = Math.max(result.maxLateDays, (now - due[0].schedule.nextReviewAt) / dayMs);
    if(pause){result.skipped++;if(day===30)result.introducedBy30=introduced;continue}
    const reviewCount = Math.min(reviewLimit, due.length);
    for (let i = 0; i < reviewCount; i += 3) {
      practice(grade, due.slice(i, Math.min(reviewCount, i + 3)), i<reviewCount/2?submitted:evening, misses);
    }
    const olderTomorrow = items.filter(row => row.schedule && shanghaiDate(row.schedule.nextReviewAt)===shanghaiDate(new Date(+now+dayMs))).length;
    const capacity = capacityForNewWords({reviewLimit, reviewed:reviewCount, due:due.length - reviewCount, olderTomorrow});
    const goal = dailyRecommendation(limit, 0, capacity, enabled);
    assert.ok(goal >= (enabled&&capacity===0?0:1) && goal <= limit);
    const stop = Math.min(items.length, introduced + goal);
    while (introduced < stop) {
      const start = introduced;
      const size = grade <= 2 ? 5 : grade <= 6 ? 8 : 10;
      while (introduced < stop && introduced - start < size &&
          items[introduced].word.unitId === items[start].word.unitId) introduced++;
      practice(grade, items.slice(start, introduced), evening, misses);
    }
    if (introduced === items.length && !result.allIntroducedDay) result.allIntroducedDay = day;
    if (day === 30) result.introducedBy30 = introduced;
  }
  result.introducedBy90 = introduced;
  return result;
}

for (const book of ['pep-g1a-v1','pep-g3a-v1','pep-g7a-v1','pep-g8b-v1','pep-g9-all-v1']) {
 for (const rhythm of ['fixed','weekend','absence','deferred','split']){
  for (const misses of [false, true]) {
    for (const limit of [1, 10, 30]) {
      const fixed = simulate(book, limit, false, misses,rhythm);
      const balanced = simulate(book, limit, true, misses,rhythm);
      console.log(JSON.stringify({fixed, balanced}));
      assert.ok(balanced.maxBacklog>=0 && fixed.maxBacklog>=0);
      if(rhythm==='fixed' && limit>=10 && ['pep-g7a-v1','pep-g8b-v1'].includes(book))assert.ok(balanced.maxBacklog < fixed.maxBacklog);
      assert.ok(balanced.introducedBy30 > 0 && balanced.introducedBy30 <= fixed.introducedBy30);
      if(rhythm==='fixed' && limit>=10 && ['pep-g7a-v1','pep-g8b-v1'].includes(book))assert.ok(balanced.maxLateDays <= fixed.maxLateDays);
    }
  }
}
}
