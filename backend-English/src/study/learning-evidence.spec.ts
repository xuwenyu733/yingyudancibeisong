import {
  chooseWeakSkill, reviewEvidence, DAY_MS, dueAssessmentCohort, exposureGapSeconds,
  makeContextPrompt, openAssessmentWindow, updateSkill,
} from './learning-evidence';

import { applyRating } from './srs';

const now = new Date('2026-12-11T15:59:59.000Z');

describe('learning evidence boundaries', () => {
  it('uses inclusive opening and exclusive closing cohorts for both assessments', () => {
    for (const days of [7, 30] as const) {
      const { gt, lte } = dueAssessmentCohort(now, days);
      expect(openAssessmentWindow(lte, days).open).toBe(+now);
      expect(openAssessmentWindow(gt, days).close).toBe(+now);
      expect(openAssessmentWindow(new Date(+gt + 1), days).close).toBe(+now + 1);
    }
  });

  it('counts one independent success per Shanghai calendar day', () => {
    const first = updateSkill(null, true, false, now);
    const repeat = updateSkill(first, true, false, new Date(+now + 250));
    const tomorrow = updateSkill(repeat, true, false, new Date(+now + 2000));
    expect([first.independentStreak, repeat.independentStreak, tomorrow.independentStreak]).toEqual([1, 1, 1]);
    expect(updateSkill(tomorrow,true,false,new Date(+now+DAY_MS/4)).independentStreak).toBe(2);
  });

  it('keeps correct assisted work visible without moving it up the independent ladder', () => {
    const success = updateSkill(null, true, false, now);
    const later = new Date(+now + DAY_MS);
    expect(updateSkill(success, true, true, later)).toMatchObject({
      independentStreak: 1, lastIndependentAt: now, dueAt: new Date(+later + DAY_MS),
    });
    expect(updateSkill(success, false, false, later).independentStreak).toBe(0);
  });

  it('prioritizes a due error while leaving a future, unavailable skill out of the choice', () => {
    const lastError = 'word-form';
    const scores = [
      { skill: 'meaning', independentStreak: 2, dueAt: now, lastError: null },
      { skill: 'spelling', independentStreak: 0, dueAt: now, lastError },
      { skill: 'context', independentStreak: 0, dueAt: new Date(+now - DAY_MS), lastError },
    ];
    expect(chooseWeakSkill(scores, ['meaning', 'listening', 'spelling'], now)).toBe('spelling');
    expect(chooseWeakSkill(scores, ['meaning', 'listening', 'spelling'], new Date(+now - 1))).toBe('listening');
  });

  it('uses the most recent practice or assessment exposure and keeps missing timing separate', () => {
    expect(exposureGapSeconds(now, undefined, null)).toBeUndefined();
    expect(exposureGapSeconds(now, new Date(+now - 90_000), new Date(+now - 25_000), new Date(+now - 1000))).toBe(1);
  });

  it('uses an exact case-insensitive cloze and declines words outside the authored form', () => {
    expect(makeContextPrompt('water', 'Water the plants before you water the shrubs.')).toBe(
      '_____ the plants before you _____ the shrubs.',
    );
    expect(makeContextPrompt('water', 'I watered the new plants.')).toBeUndefined();
    expect(makeContextPrompt('water', 'water')).toBeUndefined();
    expect(makeContextPrompt('can', "I can't find that bag.")).toBeUndefined();
    expect(makeContextPrompt('shirt', 'I wear a T-shirt.')).toBeUndefined();
    expect(makeContextPrompt('water', 'Please _____ the water.')).toBeUndefined();
    expect(makeContextPrompt('water', 'She says “water” slowly.')).toBe('She says “_____” slowly.');
  });
});

describe('review proof and scheduling', () => {
  it('makes a new skill available even when one success is due again', () => {
    const repeated = { skill: 'meaning', lastError: null, dueAt: now, independentStreak: 5 };
    expect(chooseWeakSkill([repeated], ['meaning', 'spelling'], now)).toBe('spelling');
    expect(chooseWeakSkill([{ ...repeated, lastError: 'meaning' }], ['meaning', 'spelling'], now)).toBe('meaning');
  });
  it('cannot earn a long gap by recognition alone or erase a later date by playing tiles', () => {
    const choice = reviewEvidence([], 'meaning', { lastError: null, independentStreak: 6 }, false);
    let state = applyRating(null, 3, now, choice);
    for (let n = 0; n < 8; n++) state = applyRating(state, 3, state.nextReviewAt, choice);
    expect(state.intervalDays).toBe(2);
    const first = { ...choice, productionStreak: 1 };
    for (let n = 0; n < 4; n++) state = applyRating(state, 3, state.nextReviewAt, first);
    expect(state.intervalDays).toBe(7);
    state = applyRating(state, 3, state.nextReviewAt, { ...first, productionStreak: 2 });
    expect(state.intervalDays).toBe(15);
    const early = new Date(+state.nextReviewAt - DAY_MS);
    expect(applyRating(state, 2, early, { ...choice, guidedFormat: true })).toEqual(state);
    expect(applyRating(state, 1, early, choice)).toMatchObject({ intervalDays: 1, lapses: 1 });
    expect(applyRating(state, 3, state.nextReviewAt, { ...first, unresolved: true }).intervalDays).toBe(1);
  });
});
