import {
  chooseWeakSkill, DAY_MS, dueAssessmentCohort, exposureGapSeconds,
  makeContextPrompt, openAssessmentWindow, updateSkill,
} from './learning-evidence';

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
    expect([first.independentStreak, repeat.independentStreak, tomorrow.independentStreak]).toEqual([1, 1, 2]);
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
  });
});
