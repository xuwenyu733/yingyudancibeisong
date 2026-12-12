import type { PublicStudyWord } from '../domain/types';
import { chooseWeakSkill, type Exercise, type LearningSkill, makeContextPrompt, skillFor } from './learning-evidence';
import { endOfShanghaiDay } from './srs';

function exerciseFor(grade: number, word: PublicStudyWord, index: number): Exercise {
    if (word.queueKind === 'review') {
      if (grade <= 2 && word.box < 4) return word.box <= 1 ? 'listen' : 'spell';
      if (word.box <= 1) return grade <= 2 ? 'listen' : 'spell';
      return 'write';
    }
    if (grade <= 2) return (['listen', 'read', 'spell'] as const)[index % 3];
    if (grade <= 6) return (['read', 'listen', 'spell', 'write'] as const)[index % 4];
    return (['read', 'write', 'spell', 'write'] as const)[index % 4];
  }

type SkillSnapshot = {
  wordId: string; skill: string; independentStreak: number; dueAt: Date; lastError: string | null;
};

export function chooseExercises(grade: number, selected: PublicStudyWord[], outcomes: SkillSnapshot[], day: string) {
    const byWord = new Map<string, typeof outcomes>();
    for (const row of outcomes) {
      const list = byWord.get(row.wordId) ?? [];
      list.push(row);
      byWord.set(row.wordId, list);
    }
    const todayEnd = endOfShanghaiDay(day);
    return selected.map((word, index) => {
      let exercise = exerciseFor(grade, word, index);
      const contextPrompt = grade >= 3 ? makeContextPrompt(word.spelling, word.example) : undefined;
      const outcomes = byWord.get(word.id) ?? [];
      if (word.queueKind === 'review' && outcomes.length) {
        const skills: LearningSkill[] = ['meaning', 'listening', 'spelling'];
        if (contextPrompt) skills.push('context');
        const selectedSkill = chooseWeakSkill(outcomes, skills, todayEnd);
        if (selectedSkill === 'meaning') exercise = 'read';
        if (selectedSkill === 'listening') exercise = 'listen';
        if (selectedSkill === 'spelling') {
          const retry = outcomes.find(state => state.skill === 'spelling');
          // One assisted spelling round when a word is new to a younger child
          // or was previously missed, followed by an independent written try.
          const needsHint = retry?.lastError && retry.lastError !== 'guided';
          exercise = needsHint || (!retry && grade <= 2) ? 'spell' : 'write';
        }
        if (selectedSkill === 'context') exercise = 'context';
      } else if (contextPrompt && grade >= 7 && index % 4 === 3) {
        exercise = 'context';
      }
      return {
        ...word, exercise, skill: skillFor(exercise),
        ...(exercise === 'context' ? { contextPrompt } : {}),
        showSpellingHint: grade <= 2 && exercise === 'spell',
      };
    });
  }
