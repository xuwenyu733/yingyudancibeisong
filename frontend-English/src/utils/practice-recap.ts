import type { PracticeExercise, ReviewPreview, SessionResult } from '../types/api';
import type { PracticeDraft } from './practice-storage';
import { courseRoomActivity, isSampleCourseId } from './course-samples';
import type { RoomActivity } from './room-lesson';

export type CorrectionSupport = 'independent' | 'choice' | 'hint' | 'reading';
export interface PracticeCorrection { wordId: string; support: CorrectionSupport }
export interface RecapWord { wordId: string; spelling: string; meaning: string; exercise: PracticeExercise; userAnswer: string }

export interface PracticeRecap {
  sessionId: string;
  childId: string;
  completedAt: number;
  result: SessionResult;
  roomActivity?: RoomActivity;
  evidenceVersion?: 2;
  first: { independent: number; choice?: number; hinted: number; reading: number };
  corrected: string[];
  correctionCounts?: { choice: number; hint: number; reading: number };
  wrongs: RecapWord[];
}

export const validPracticeReceipt = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const normalizeSpelling = (value: string) => value.trim().toLowerCase().replace(/\s+/g, '');
export const matchesPracticeSpelling = (value: string, expected: string) =>
  value.trim() === expected.trim() || normalizeSpelling(value) === normalizeSpelling(expected.split('/')[0]);

export function practiceEvidence(word: { exercise: PracticeExercise; showSpellingHint?: boolean },
  answer: { readingFallback?: boolean; assisted?: boolean }): CorrectionSupport {
  if (answer.readingFallback) return 'reading';
  if (answer.assisted) return 'hint';
  if (word.exercise === 'spell') return 'choice';
  return word.showSpellingHint ? 'hint' : 'independent';
}

export function practiceRecap(draft: PracticeDraft, result: SessionResult): PracticeRecap {
  const first = { independent:0, choice:0, hinted:0, reading:0 };
  const wrongs: RecapWord[] = [];
  const wrongWords = new Map<string, PracticeDraft['words'][number]>();
  for (const [index,word] of draft.words.entries()) {
    const response = draft.answers[index];
    if (response?.wordId !== word.id || typeof response.answer !== 'string') continue;
    const correct = ['spell','write','context'].includes(word.exercise)
      ? matchesPracticeSpelling(response.answer,word.spelling) : response.answer.trim() === word.meaning.trim();
    if (correct) {
      const evidence = practiceEvidence(word,response);
      if (evidence === 'hint') first.hinted++;
      else first[evidence]++;
    } else {
      wrongs.push({wordId:word.id,spelling:word.spelling,meaning:word.meaning,exercise:word.exercise,userAnswer:response.answer});
      wrongWords.set(word.id,word);
    }
  }
  const corrected: string[] = [];
  const correctionCounts = {choice:0,hint:0,reading:0};
  const counted = new Set<string>();
  for (const correction of draft.corrections || []) {
    const word = wrongWords.get(correction.wordId);
    if (!word || counted.has(correction.wordId)) continue;
    counted.add(correction.wordId);
    const kind = correction.support === 'independent' ? practiceEvidence(word,{}) : correction.support;
    if (kind === 'independent') corrected.push(word.spelling);
    else correctionCounts[kind]++;
  }
  const courseId = draft.courseId ?? (isSampleCourseId(draft.preparedLesson) ? draft.preparedLesson : undefined);
  const assessmentDays = result.assessmentDays ?? (result.assessment ? 7 : undefined);
  return {sessionId:draft.sessionId,childId:draft.childId,completedAt:draft.finishedAt || Date.now(),
    result,roomActivity:courseRoomActivity(draft.words, assessmentDays, courseId),evidenceVersion:2,first,corrected,correctionCounts,wrongs};
}

export function checkedFirstEvidence(recap: PracticeRecap | null, correct: number) {
  if (recap?.evidenceVersion !== 2 || recap.result.assessment) return;
  const {independent,choice = 0,hinted,reading} = recap.first;
  if (independent + choice + hinted + reading !== correct) return;
  // The receipt excludes items relegated to diagnostic practice due to quota or stale windows.
  const official = recap.result.independentCorrect;
  return {independent: typeof official === 'number' ? official : independent,choice,hinted,reading};
}

export function reviewPreviewText(next: ReviewPreview | undefined, today?: string) {
  if (!next || !/^\d{4}-\d{2}-\d{2}$/.test(next.day) || !Number.isInteger(next.count) || next.count < 1) return '';
  const current = today || new Date(Date.now() + 8 * 60 * 60_000).toISOString().slice(0,10);
  if (next.day < current) return '';
  const [,month,day] = next.day.split('-');
  return next.day === current ? `今天有 ${next.count} 个词到期` : `${Number(month)} 月 ${Number(day)} 日有 ${next.count} 个词到期`;
}
