import { applyRating, endOfShanghaiDay, REVIEW_GAPS } from './srs';
import { judgeZhToEn } from './answer-judge';

describe('scheduled reviews in China local time', () => {
  const time = new Date('2026-12-12T15:59:10Z');

  it('introduces tomorrow, advances only at the due date and caps long intervals', () => {
    let state = applyRating(null, 3, time);
    expect(state.intervalDays).toBe(1);
    expect(state.nextReviewAt.getTime()).toBeGreaterThan(endOfShanghaiDay('2026-12-12').getTime());
    expect(applyRating(state, 3, new Date(+time + 12000))).toEqual(state);
    const intervals = [state.intervalDays];
    for (let i = 1; i <= REVIEW_GAPS.length; i++) {
      state = applyRating(state, 3, state.nextReviewAt);
      intervals.push(state.intervalDays);
    }
    expect(intervals).toEqual([1, 2, 4, 7, 15, 30, 60, 60]);
    expect(state.box).toBe(7);
    expect(state.lapses).toBe(0);
  });

  it('distinguishes a silent player from a wrong answer or a hint', () => {
    const proof = { readInstead: true, productionStreak: 2, guidedFormat: false, unresolved: false };
    const initial = applyRating(null, 3, time);
    const known = applyRating(initial, 3, initial.nextReviewAt);
    expect(applyRating(known, 2, time, proof)).toEqual(known);
    const same = applyRating(known, 2, known.nextReviewAt, proof);
    expect(same).toMatchObject({ intervalDays: 2, ease: known.ease, lapses: 0, lastRating: 2 });
    expect(applyRating(known, 1, known.nextReviewAt, proof)).toMatchObject({ intervalDays: 1, lapses: 1 });
    expect(applyRating(known, 2, known.nextReviewAt, { ...proof, readInstead: false }).intervalDays).toBe(1);
    expect(applyRating(known, 2, known.nextReviewAt, { ...proof, unresolved: true }).intervalDays).toBe(1);
    expect(applyRating({ ...known, box: 7, intervalDays: 60 }, 2, known.nextReviewAt, proof).intervalDays).toBe(7);
  });

  it('uses the whole due day, not the same hour, and brings assisted and missed words back', () => {
    const initial = applyRating(null, 3, time);
    const due = applyRating(initial, 3, new Date('2026-12-12T16:00:03Z'));
    expect(due.intervalDays).toBe(2);
    const partial = applyRating(due, 2, due.nextReviewAt);
    expect(partial).toMatchObject({ box: 1, intervalDays: 1, lapses: 0 });
    const miss = applyRating(due, 1, due.nextReviewAt);
    expect(miss).toMatchObject({ box: 1, intervalDays: 1, lapses: 1 });
    const early = applyRating(miss, 3, new Date(+due.nextReviewAt + 12000));
    expect(early.box).toBe(1);
    expect(early.nextReviewAt).toEqual(miss.nextReviewAt);
  });
});

describe('typing classroom words and phrases', () => {
  it('accepts valid personal substitutions only when writing an idiom from its meaning', () => {
    for (const [answer, word, ok] of [
      ['take my temperature', "take one's temperature", true],
      ['take me temperature', "take one's temperature", false],
      ['to our surprise', "to someone's surprise", true],
      ['show him around', 'show someone around', true],
      ['show he around', 'show someone around', false],
      ["put myself in your shoes", "put oneself in someone's shoes", true],
      ['me', 'someone', false], ['try very best', "try one's best", false],
      ['try my', "try one's best", false], ['me', 'I', false],
    ] as const) {
      expect(judgeZhToEn(answer, word, [], '', true)).toBe(ok);
      expect(judgeZhToEn(answer, word)).toBe(false);
    }
  });

  it('distinguishes the noun practice from the verb on both sides of the Atlantic', () => {
    expect(judgeZhToEn('practise', 'practice', [], '练习（名词）')).toBe(false);
    expect(judgeZhToEn('practice', 'practise', [], '练习（动词）')).toBe(true);
  });

  it.each([
    ['us/uk','US/UK',false], ['US/UK','US/UK',true], ['UK','US/UK',true],
    ['can’t', "can't", true], ['cant', "can't", false], ['its', "it's", false],
    ['T‑shirt','T-shirt',true], ['cafe','café',true], ['COLOR','colour',true],
    ['too...to...','too … to …',true], ['from…to…', 'from … to …', true],
    ['wa.ter','water',false], ['w.a.t.e.r','water',false], ['wa...ter','water',false],
    ['water.', 'water', true], ['U.S.A.','USA',true], ['U. K.', 'UK', true],
    ['J. K. Rowling','J.K. Rowling',true], ['IM Pei','I. M. Pei',true],
    ['as ... as','as … as',true], ['too to', 'too … to …', true],
    ['everyday', 'every day', false], ['a long', 'along', false], [' post   office ', 'post office', true],
    ['icecream', 'ice cream', false], ['lots of','a lot of / lots of',true], ['…', '…', false], ['—','yes',false],
  ] as const)('judges %s for %s', (value, target, expected) => {
    expect(judgeZhToEn(value, target)).toBe(expected);
  });
});
