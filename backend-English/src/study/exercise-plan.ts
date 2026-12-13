import type { PublicStudyWord } from '../domain/types';
import { chooseWeakSkill, type Exercise, type LearningSkill, makeContextPrompt, skillFor, skillMiss, type SkillSnapshot } from './learning-evidence';
import { endOfShanghaiDay } from './srs';

function exerciseFor(grade: number, word: PublicStudyWord, index: number): Exercise {
  if (word.queueKind === 'review') {
    if (grade <= 2 && word.box < 4) return word.box <= 1 ? 'listen' : 'spell';
    return word.box <= 1 ? 'spell' : 'write';
  }
  if (grade <= 2) return (['listen', 'read', 'spell'] as const)[index % 3];
  if (grade <= 6) return (['read', 'listen', 'spell', 'write'] as const)[index % 4];
  return (['read', 'write', 'spell', 'write'] as const)[index % 4];
}

type SkillRow = SkillSnapshot & { wordId: string };

export function chooseExercises(grade: number, selected: PublicStudyWord[], outcomes: SkillRow[], day: string) {
  const byWord = new Map<string, SkillRow[]>();
  for (const row of outcomes) {
    const list = byWord.get(row.wordId) ?? [];
    list.push(row);
    byWord.set(row.wordId, list);
  }
  const todayEnd = endOfShanghaiDay(day);
  return selected.map((word, index) => {
    let exercise = exerciseFor(grade, word, index);
    const contextPrompt = grade >= 3 ? makeContextPrompt(word.spelling, word.example) : undefined;
    const history = byWord.get(word.id) ?? [];
    if (word.queueKind === 'review' && history.length) {
      const skills: LearningSkill[] = grade <= 2 ? ['listening', 'meaning', 'spelling']
        : grade <= 6 ? ['spelling', 'listening', 'meaning'] : ['spelling', 'meaning', 'listening'];
      if (contextPrompt) skills.push('context');
      // A listen-to-text fallback gives no listening evidence. Offer a
      // different task on the very next review, then let the device retry.
      const latest = history.slice().sort((a, b) => (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0))[0];
      const available = latest.lastError === 'audio-text' ? skills.filter(skill => skill !== 'listening') : skills;
      const skill = chooseWeakSkill(history, available, todayEnd);
      if (skill === 'meaning') exercise = 'read';
      if (skill === 'listening') exercise = 'listen';
      if (skill === 'spelling') {
        const retry = history.find(state => state.skill === 'spelling');
        // A scaffold is useful after a miss. On the following visit ask for
        // production, with optional help, rather than another choice question.
        const needsHint = skillMiss(retry?.lastError ?? null);
        exercise = needsHint || (!retry && grade <= 2) ? 'spell' : 'write';
      }
      if (skill === 'context') exercise = 'context';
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
