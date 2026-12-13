import type { PracticeExercise, ReviewPreview, SessionResult } from '../contracts/api';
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
import { matchesPracticeSpelling, normalizeSpelling } from './learning-drills';
export { matchesPracticeSpelling };

// Only name a single-letter error when that change explains the entire answer.
export function spellingFeedback(answer: string, expected: string) {
  const actual = normalizeSpelling(answer);
  const target = normalizeSpelling(expected.split('/')[0]);
  const start = [...target].findIndex((letter,index) => letter !== actual[index]);
  const i = start === -1 ? target.length : start;
  const place = '第 ' + (i + 1) + ' 个字母';
  if (!/^[a-z]+$/.test(target) || !/^[a-z]+$/.test(actual)) return '再对照一下正确拼写，注意字母和符号。';
  if (target.length === actual.length + 1 && actual.slice(i) === target.slice(i + 1)) {
    return place + '漏了「' + target[i] + '」，补上再读一遍。';
  }
  if (actual.length === target.length + 1 && actual.slice(i + 1) === target.slice(i)) {
    return place + '「' + actual[i] + '」多写了，去掉它再读一遍。';
  }
  if (actual.length === target.length && i + 1 < target.length &&
      actual[i] === target[i + 1] && actual[i + 1] === target[i] && actual.slice(i + 2) === target.slice(i + 2)) {
    return '「' + actual.slice(i,i + 2) + '」顺序反了，换成「' + target.slice(i,i + 2) + '」。';
  }
  return '对照' + place + '，应该写「' + target[i] + '」。';
}

export function practiceEvidence(word: { exercise: PracticeExercise; showSpellingHint?: boolean },
  answer: { readingFallback?: boolean; assisted?: boolean }): CorrectionSupport {
  if (answer.readingFallback) return 'reading';
  if (answer.assisted) return 'hint';
  if (word.exercise === 'spell' || word.exercise === 'tiles') return 'choice';
  return word.showSpellingHint ? 'hint' : 'independent';
}

export function testReceipt(sessionId: string, childId: string, result: SessionResult): PracticeRecap {
  if (!result.unitTest) throw new Error('没有找到单元测试记录。');
  return { sessionId, childId, completedAt: Date.now(), result, evidenceVersion: 2,
    first: { independent: result.correct, hinted: 0, reading: 0 },
    corrected: [], wrongs: result.unitTest.wrongs };
}

export function practiceRecap(draft: PracticeDraft, result: SessionResult): PracticeRecap {
  if (result.unitTest) return testReceipt(draft.sessionId, draft.childId, result);
  const first = { independent:0, choice:0, hinted:0, reading:0 };
  const wrongs: RecapWord[] = [];
  const wrongWords = new Map<string, PracticeDraft['words'][number]>();
  for (const [index,word] of draft.words.entries()) {
    const response = draft.answers[index];
    if (response?.wordId !== word.id || typeof response.answer !== 'string') continue;
    const correct = ['spell','write','context','dictation','tiles'].includes(word.exercise)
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

// Lead with observed progress. Only independently corrected words can earn
// that wording, and delayed assessments must not reveal the answers early.
export function practiceHighlight(recap: PracticeRecap | null) {
  if (!recap || recap.result.assessment || recap.result.unitTest) return null;
  const { total, correct } = recap.result;
  const corrected = recap.evidenceVersion === 2 ? recap.corrected : [];
  const missed = recap.wrongs.find(item => !corrected.includes(item.spelling)) || recap.wrongs[0];
  const title = correct === total ? '第一遍就全答对了！'
    : corrected.length ? '再试时自己改对 ' + corrected.length + ' 词 · ' + corrected.slice(0,3).join('、')
    : '这一组练完了 ' + total + ' 个词';
  let tip = '';
  if (missed && missed.meaning && missed.spelling && missed.meaning.length <= 24 && missed.spelling.length <= 24) {
    tip = missed.exercise === 'read' || missed.exercise === 'listen'
      ? '过一会儿，试着说出「' + missed.spelling + '」的意思。'
      : '过一会儿，试着拼出「' + missed.meaning + '」的英文。';
  } else if (correct === total) {
    tip = recap.roomActivity ? '去小屋试试刚学会的词吧。' : '挑一个喜欢的词，试着说一句话。';
  } else {
    tip = '挑一个没记牢的词，读一遍，再试一次。';
  }
  return { title, tip };
}

export function practiceBreakdown(result?: SessionResult) {
  if (!result || result.assessment || result.unitTest) return '';
  const { introduced, practicedReviews, learned, reviewed, total, correct } = result;
  const parts: string[] = [];
  if (typeof introduced === 'number' && typeof practicedReviews === 'number') {
    if (introduced) parts.push('新学 ' + introduced + ' 词');
    if (practicedReviews) parts.push('复习 ' + practicedReviews + ' 词');
  } else {
    // Historical receipts captured correct hits, not every new/review attempt.
    if (learned) parts.push('新词答对 ' + learned + ' 词');
    if (reviewed) parts.push('复习答对 ' + reviewed + ' 词');
  }
  if (total > correct) parts.push('首答错 ' + (total - correct) + ' 词');
  return parts.join(' · ');
}

export function reviewPreviewText(next: ReviewPreview | undefined, today?: string) {
  if (!next || !/^\d{4}-\d{2}-\d{2}$/.test(next.day) || !Number.isInteger(next.count) || next.count < 1) return '';
  const current = today || new Date(Date.now() + 8 * 60 * 60_000).toISOString().slice(0,10);
  if (next.day < current) return '';
  const [,month,day] = next.day.split('-');
  return next.day === current ? `今天有 ${next.count} 个词到期` : `${Number(month)} 月 ${Number(day)} 日有 ${next.count} 个词到期`;
}
