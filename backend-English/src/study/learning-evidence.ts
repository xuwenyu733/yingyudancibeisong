import { shanghaiDate } from '../common/day';
import { REVIEW_GAPS, type ReviewProof } from './srs';
import { wordHead } from './answer-judge';

export const DAY_MS = 86_400_000;
export const ASSESSMENT_DAYS = [7, 30] as const;
export const ASSESSMENT_WINDOW_MS = 2 * DAY_MS;
export const LEARNING_SKILLS = ['meaning', 'listening', 'spelling', 'context'] as const;
export type AssessmentDays = (typeof ASSESSMENT_DAYS)[number];
export type LearningSkill = (typeof LEARNING_SKILLS)[number];
export type Exercise = 'read' | 'listen' | 'spell' | 'write' | 'context' | 'dictation' | 'tiles';
export type ErrorKind = 'skipped' | 'meaning' | 'listening' | 'spelling' | 'letter-order' | 'word-form' | 'context';

const exerciseSkills: Record<Exercise, LearningSkill> = {
  read: 'meaning', listen: 'listening', dictation: 'spelling', tiles: 'spelling', spell: 'spelling', write: 'spelling', context: 'context',
};

export function skillFor(exercise: Exercise, readingFallback = false): LearningSkill {
  return readingFallback && exercise === 'listen' ? 'meaning' : exerciseSkills[exercise];
}

export function makeContextPrompt(spelling: string, example?: string | null) {
  if (!example || example.includes('_____')) return undefined;
  const target = wordHead(spelling);
  if (!/^[a-z]+(?:[-' ][a-z]+)*$/i.test(target)) return undefined;
  // A simple exact-form cloze is safe for existing books. Inflection is only
  // assessed when an editor supplies a sentence requiring that form.
  const escaped = target.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
  // Don't turn "can" into a blank inside "can't" or a compound.
  const edge = String.raw`[\p{L}\p{M}\p{N}_]`;
  const join = "['’‐‑-]";
  const exact = new RegExp('(?<!' + edge + ')(?<!' + edge + join + ')' +
    escaped + '(?!' + edge + ')(?!' + join + edge + ')', 'giu');
  const prompt = example.replace(exact, '_____');
  return prompt === example || prompt.replace(/_____/g, '').trim().length < 6 ? undefined : prompt;
}

function normalizedLetters(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[^a-z]/g, '');
}

export function identifyError(skill: LearningSkill, answer: string, spelling: string): ErrorKind {
  if (answer === '—' || answer === '我不会' || answer === '我不知道') return 'skipped';
  if (skill === 'meaning' || skill === 'listening') return skill;
  const found = normalizedLetters(answer);
  const expected = normalizedLetters(wordHead(spelling));
  if (found && expected && found !== expected && [...found].sort().join('') === [...expected].sort().join('')) {
    return 'letter-order';
  }
  const irregular:Record<string,string[]>={go:['went','gone'],write:['wrote','written'],take:['took','taken'],do:['did','done'],be:['am','is','are','was','were','been'],have:['had','has'],child:['children'],see:['saw','seen'],buy:['bought'],come:['came'],run:['ran'],eat:['ate','eaten'],make:['made'],foot:['feet'],tooth:['teeth'],mouse:['mice']};
  const forms=[expected+'s',expected+'es',...(Object.hasOwn(irregular,expected)?irregular[expected]:[])];
  if(/[^aeiou]y$/.test(expected))forms.push(expected.slice(0,-1)+'ies',expected.slice(0,-1)+'ied');
  if(/^(?:run|swim|get|put|sit|stop|plan|cut|begin|win|forget|shop|drop|prefer|travel)$/.test(expected)){
    forms.push(expected+expected.slice(-1)+'ing',expected+expected.slice(-1)+'ed');
  }else{
    forms.push(expected.replace(/([^e])e$/,'$1')+'ing',expected+(/e$/.test(expected)?'d':'ed'));
  }
  if (found && expected && forms.includes(found)) return 'word-form';
  return skill;
}

export function openAssessmentWindow(learnedAt: Date, days: AssessmentDays) {
  const open = learnedAt.getTime() + days * DAY_MS;
  return { open, close: open + ASSESSMENT_WINDOW_MS };
}

export function dueAssessmentCohort(now: Date, days: AssessmentDays) {
  const newest = now.getTime() - days * DAY_MS;
  return { gt: new Date(newest - ASSESSMENT_WINDOW_MS), lte: new Date(newest) };
}

// Preserve the score as taken. A known change to the answer or the meaning
// rules the old result out of scheduling and practice for the new content.
// Legacy records without snapshots retain their previous treatment.
export function matchesRecallContent(
  attempt: { spellingSnapshot: string | null; meaningSnapshot: string | null },
  word: { spelling: string; meaning: string },
) {
  return (attempt.spellingSnapshot == null || attempt.spellingSnapshot === word.spelling) &&
    (attempt.meaningSnapshot == null || attempt.meaningSnapshot === word.meaning);
}

export function exposureGapSeconds(now: Date, ...exposures: (Date | null | undefined)[]) {
  const last = Math.max(0, ...exposures.map(date => date?.getTime() ?? 0));
  return last > 0 ? Math.max(0, Math.floor((now.getTime() - last) / 1000)) : undefined;
}

export function updateSkill(
  prior: { independentStreak: number; lastIndependentAt: Date | null } | null,
  correct: boolean,
  assisted: boolean,
  now: Date,
) {
  const firstIndependentToday = !prior?.lastIndependentAt ||
    (shanghaiDate(prior.lastIndependentAt)!==shanghaiDate(now) && +now - +prior.lastIndependentAt >= DAY_MS/4);
  let independentStreak = prior?.independentStreak ?? 0;
  let lastIndependentAt = prior?.lastIndependentAt ?? null;
  let step = 1;
  if (!correct) {
    independentStreak = 0;
  } else if (!assisted) {
    if (firstIndependentToday || independentStreak === 0) independentStreak += 1;
    if(firstIndependentToday||!prior?.independentStreak)lastIndependentAt = now;
    step = REVIEW_GAPS[Math.min(independentStreak, REVIEW_GAPS.length) - 1];
  }
  return { independentStreak, lastIndependentAt, lastAt: now, dueAt: new Date(now.getTime() + step * DAY_MS) };
}


export interface SkillSnapshot {
  skill: string;
  independentStreak: number;
  dueAt: Date;
  lastAt?: Date;
  lastError: string | null;
}

export function skillMiss(value: string | null) {
  return !!value && value !== 'guided' && value !== 'audio-text';
}

// A due error has priority. A familiar type must not permanently outrank a
// never-tested skill just because its skill clock runs faster than the word clock.
export function chooseWeakSkill(
  states: SkillSnapshot[],
  available: readonly LearningSkill[],
  todayEnd: Date,
): LearningSkill | undefined {
  const priority = new Map<string, number>(available.map((skill, i) => [skill, i]));
  const seen = states.filter(state => priority.has(state.skill));
  const outstanding = seen.filter(state => state.dueAt <= todayEnd);
  const rank = (a: SkillSnapshot, b: SkillSnapshot) =>
    a.independentStreak - b.independentStreak ||
    a.dueAt.getTime() - b.dueAt.getTime() ||
    priority.get(a.skill)! - priority.get(b.skill)!;
  const fix = outstanding.filter(s => skillMiss(s.lastError)).sort(rank)[0];
  if (fix) return fix.skill as LearningSkill;
  const scaffold = outstanding.find(s => s.skill === 'spelling' && s.lastError === 'guided');
  if (scaffold) return 'spelling';
  const unseen = available.find(skill => !seen.some(s => s.skill === skill));
  if (unseen) return unseen;
  // For voluntary practice, work on the least established skill. A tie goes
  // to the least recently tested, then the grade-specific ordering.
  const due = outstanding.length ? outstanding : seen;
  const weak = due.slice().sort((a, b) => Number(!a.lastError) - Number(!b.lastError) || rank(a, b))[0];
  return weak?.skill as LearningSkill | undefined;
}

export function independentRecall(exercise: Exercise, assisted: boolean) {
  return !assisted && (exercise === 'write' || exercise === 'context' || exercise === 'dictation');
}

export function reviewEvidence(
  others: readonly Pick<SkillSnapshot, 'skill' | 'independentStreak' | 'lastError'>[],
  skill: LearningSkill, progress: Pick<SkillSnapshot, 'independentStreak' | 'lastError'>,
  guidedFormat: boolean,
): ReviewProof {
  let productionStreak = 0;
  let unresolved = false;
  for (const row of [...others.filter(s => s.skill !== skill), { skill, ...progress }]) {
    if (skillMiss(row.lastError)) unresolved = true;
    if (row.skill === 'spelling' || row.skill === 'context') {
      productionStreak = Math.max(productionStreak, row.independentStreak);
    }
  }
  // Context familiarity cannot stand in for a word the child has
  // only spelled with scaffolding.
  const spelling=skill==='spelling'?progress:others.find(s=>s.skill==='spelling');
  if (spelling && !spelling.independentStreak)productionStreak=0;
  return { productionStreak, unresolved, guidedFormat };
}
