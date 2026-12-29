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

type RecentAttempt = {
  skill: string | null;
  exercise: string | null;
  correct: boolean;
  assisted: boolean;
  readingFallback: boolean;
};

// Last three scored first attempts, newest first. An error still gets its
// follow-up. After two consecutive misses or scaffolds, change the cue for
// one visit instead of drilling the same skill indefinitely.
function availableSkills(skills: LearningSkill[], recent: readonly RecentAttempt[], latest: SkillRow) {
  const [last, before] = recent;
  const weak = (a: RecentAttempt) => !a.correct || a.assisted;
  const stuck = last && before && weak(last) && weak(before) &&
    (last.skill === before.skill || (!last.correct && !before.correct));
  const unavailable = recent.some(row => row.exercise === 'listen' && row.readingFallback)
    || (!last && latest.lastError === 'audio-text');
  const usable = unavailable ? skills.filter(skill => skill !== 'listening') : skills;
  const deferReading = last?.exercise === 'listen' && last.readingFallback && last.correct;
  const varied = usable.filter(skill => !(stuck && (skill === last.skill || skill === before.skill)) &&
    !(deferReading && skill === 'meaning'));
  if (stuck && recent[2] && weak(recent[2])) {
    const fresh = varied.filter(skill => skill !== recent[2].skill);
    if (fresh.length) return fresh;
  }
  if (varied.length) return varied;
  const alternate = usable.filter(skill => skill !== last?.skill);
  return alternate.length ? alternate : usable;
}

export function chooseExercises(
  grade: number, selected: PublicStudyWord[], outcomes: SkillRow[], day: string,
  recentByWord: ReadonlyMap<string, readonly RecentAttempt[]> = new Map(), variant = 0,
) {
  const byWord = new Map<string, SkillRow[]>();
  for (const row of outcomes) {
    const list = byWord.get(row.wordId) ?? [];
    list.push(row);
    byWord.set(row.wordId, list);
  }
  const todayEnd = endOfShanghaiDay(day);
  return selected.map((word, index) => {
    let exercise = exerciseFor(grade, word, index+variant);
    const contextPrompt = grade >= 3 ? makeContextPrompt(word.spelling, word.example) : undefined;
    const history = byWord.get(word.id) ?? [];
    if (word.queueKind === 'review' && history.length) {
      const skills: LearningSkill[] = grade <= 2 ? ['listening', 'meaning', 'spelling']
        : grade <= 6 ? ['spelling', 'listening', 'meaning'] : ['spelling', 'meaning', 'listening'];
      if (contextPrompt) skills.push('context');
      // A silent device should still offer productive practice. Retry
      // listening after other cues have had a turn, without awarding it.
      const latest = history.slice().sort((a, b) => (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0))[0];
      const available = availableSkills(skills, recentByWord.get(word.id) ?? [], latest);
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
    } else if (contextPrompt && grade >= 7 && (index+variant) % 4 === 3) {
      exercise = 'context';
    }
    return {
      ...word, exercise, skill: skillFor(exercise),
      ...(exercise === 'context' ? { contextPrompt } : {}),
      showSpellingHint: grade <= 2 && exercise === 'spell',
    };
  });
}
