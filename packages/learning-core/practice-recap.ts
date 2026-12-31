import type { PracticeExercise, ReviewPreview, SessionResult } from '../contracts/api';
import type { PracticeDraft } from './practice-storage';
import { courseRoomActivity, isSampleCourseId } from './course-samples';
import type { RoomActivity } from './room-lesson';

// The server tracks two daily counters per word: independent recall, and
// all supported or recognition attempts combined.
export const repeatedReviewNote =
  '同一天复习同一个词，独立写对和其他方式答对分开计分。每类第一次 5 分，第二次 2 分，之后不再加分。';

export type CorrectionSupport = 'independent' | 'choice' | 'hint' | 'reading';
export interface PracticeCorrection { wordId: string; support: CorrectionSupport; exercise?: PracticeExercise }
export interface RecapWord { unavailable?:boolean;audioUrl?:string;wordId: string; spelling: string; meaning: string; exercise: PracticeExercise; userAnswer: string; contextAnswer?: string; usageCue?: string; answerCue?: string }

export interface PracticeRecap {
  sessionId: string;
  childId: string;
  completedAt: number;
  result: SessionResult;
  roomActivity?: RoomActivity;
  roomWordId?: string;
  dailyPractice?: boolean;
  evidenceVersion?: 2;
  first: { independent: number; choice?: number; hinted: number; reading: number };
  corrected: string[];correctedIds?:string[];
  correctionCounts?: { choice: number; hint: number; reading: number };
  wrongs: RecapWord[];
}

export const validPracticeReceipt = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
import { contextTarget, matchesPracticeSpelling } from './learning-drills';
export { matchesPracticeSpelling };

import { spellingFeedback } from './spelling-feedback';
import { alternateFormHint } from './sense-review';
export { spellingFeedback };

export function reviewMistake(item: RecapWord) {
  if (!['write', 'dictation', 'context', 'tiles'].includes(item.exercise)) return '';
  if (item.exercise === 'context' && item.contextAnswer) {
    const tip = spellingFeedback(item.userAnswer, item.contextAnswer, true, true);
    return tip || '这道题只填「' + item.contextAnswer + '」，不用抄写整条短语。';
  }
  const alternative = alternateFormHint({ ...item, id:item.wordId }, item.userAnswer);
  if (alternative) return alternative;
  if (item.usageCue && item.answerCue) {
    return item.userAnswer.trim() + '（' + item.answerCue + '）。本题用 ' + item.spelling + '（' + item.usageCue + '）。';
  }
  const tip = item.userAnswer && item.userAnswer !== '—' && spellingFeedback(item.userAnswer, item.spelling, true, true);
  return tip || (item.usageCue ? '本题用 ' + item.spelling + '（' + item.usageCue + '）。' : '');
}

export function practiceEvidence(word: { exercise: PracticeExercise; showSpellingHint?: boolean },
  answer: { readingFallback?: boolean; assisted?: boolean }): CorrectionSupport {
  if (answer.readingFallback) return 'reading';
  if (answer.assisted) return 'hint';
  if (['read', 'listen', 'spell', 'tiles'].includes(word.exercise)) return 'choice';
  return word.showSpellingHint ? 'hint' : 'independent';
}

export function testReceipt(sessionId: string, childId: string, result: SessionResult): PracticeRecap {
  if (!result.unitTest) throw new Error('没有找到单元测试记录。');
  return { sessionId, childId, completedAt:Date.parse(result.unitSubmittedAt||'')||Date.parse((result.day||'')+'T00:00:00+08:00')||Date.now(), result, evidenceVersion: 2,
    first: { independent: result.correct, hinted: 0, reading: 0 },
    corrected: [], wrongs: result.unitTest.wrongs };
}

export function practiceRecap(draft: PracticeDraft, result: SessionResult): PracticeRecap {
  if (result.unitTest) return testReceipt(draft.sessionId, draft.childId, result);
  if (result.assessment && result.assessmentWrongs) {
    return { sessionId: draft.sessionId, childId: draft.childId, completedAt: draft.finishedAt || Date.now(),
      result, evidenceVersion: 2, first: { independent: result.independentCorrect ?? 0, hinted: 0, reading: 0 },
      corrected: [], wrongs: result.assessmentWrongs };
  }
  const first = { independent:0, choice:0, hinted:0, reading:0 };
  const wrongs: RecapWord[] = [];
  const wrongWords = new Map<string, PracticeDraft['words'][number]>();
  for (const [index,word] of draft.words.entries()) {
    const response = draft.answers[index];
    if (response?.wordId !== word.id || typeof response.answer !== 'string') continue;
    const correct = ['spell','write','context','dictation','tiles'].includes(word.exercise)
      ? matchesPracticeSpelling(response.answer,word.exercise==='context'?contextTarget(word):word.spelling,word.meaning,word.exercise === 'write',word.exercise !== 'tiles',
        word.exercise === 'context' ? word.contextPrompt : undefined) : response.answer.trim() === word.meaning.trim();
    if (correct) {
      const evidence = practiceEvidence(word,response);
      if (evidence === 'hint') first.hinted++;
      else first[evidence]++;
    } else {
      const contrast = word.usageContrasts?.find(other => matchesPracticeSpelling(response.answer, other.spelling, word.meaning));
      wrongs.push({
        wordId:word.id, audioUrl:word.audioUrl,spelling:word.spelling, meaning:word.meaning+(word.contextAnswer?' · 本次填空 '+word.contextAnswer:''), exercise:word.exercise, userAnswer:response.answer,
        ...(word.contextAnswer ? { contextAnswer:contextTarget(word) } : {}),
        ...(word.usageCue ? {usageCue:word.usageCue} : {}), ...(contrast ? {answerCue:contrast.cue} : {}),
      });
      wrongWords.set(word.id,word);
    }
  }
  const corrected:string[]=[], correctIds:string[]=[];
  const correctionCounts = {choice:0,hint:0,reading:0};
  // Count a missed word once. A choice followed by an unaided spelling
  // demonstrates more than a choice alone, but never rewrites the first try.
  const strongest = new Map<string, CorrectionSupport>();
  const weight = { independent: 4, choice: 3, hint: 2, reading: 1 };
  for (const correction of draft.corrections || []) {
    const word = wrongWords.get(correction.wordId);
    if (!word) continue;
    const kind = correction.support === 'independent'
      ? practiceEvidence(correction.exercise ? { exercise: correction.exercise } : word, {}) : correction.support;
    const best = strongest.get(word.id);
    if (!best || weight[kind] > weight[best]) strongest.set(word.id,kind);
  }
  for (const [id,kind] of strongest) {
    if (kind === 'independent') {corrected.push(wrongWords.get(id)!.spelling);correctIds.push(id);}
    else correctionCounts[kind]++;
  }
  const courseId = draft.courseId ?? (isSampleCourseId(draft.preparedLesson) ? draft.preparedLesson : undefined);
  const assessmentDays = result.assessmentDays ?? (result.assessment ? 7 : undefined);
  const roomActivity = courseRoomActivity(draft.words, assessmentDays, courseId, draft.grade);
  // Restrict the optional room prompt to one textbook entry. No answer,
  // learner name, sound URL or score is transferred to the room.
  const roomWordId = roomActivity && !assessmentDays && !result.unitTest ? draft.words.find(word =>
    /^pep-g[1-9](?:[ab](?:-classic|-start)?|-all)-v1-u\d{2}-w\d{3}$/.test(word.id) &&
    courseRoomActivity([word], undefined, courseId, draft.grade) === roomActivity)?.id : undefined;
  return {sessionId:draft.sessionId,childId:draft.childId,completedAt:draft.finishedAt || Date.now(),
    result,dailyPractice:draft.dailyPractice,roomActivity,...(roomWordId ? {roomWordId} : {}),evidenceVersion:2,first,corrected,correctedIds:correctIds,correctionCounts,wrongs};
}

export function checkedFirstEvidence(recap: PracticeRecap | null, correct: number) {
  if (recap?.evidenceVersion !== 2 || !recap.first || recap.result.assessment) return;
  const {independent,choice = 0,hinted,reading} = recap.first;
  if (independent + choice + hinted + reading !== correct) return;
  const score = recap.result;
  if (score.choiceCorrect != null && score.hintedCorrect != null && score.fallbackCorrect != null &&
    score.independentCorrect != null) {
    return { independent: score.independentCorrect, choice: score.choiceCorrect,
      hinted: score.hintedCorrect, reading: score.fallbackCorrect };
  }
  return { independent, choice, hinted, reading };
}

export function firstAnswerText(first: ReturnType<typeof checkedFirstEvidence>) {
  if (!first) return '';
  return [
    first.independent && '首答独立答对 ' + first.independent + ' 词',
    first.choice && '选择辨认 ' + first.choice + ' 词',
    first.hinted && '借提示答对 ' + first.hinted + ' 词',
    first.reading && '改看文字后答对 ' + first.reading + ' 词',
  ].filter(Boolean).join(' · ');
}

// Lead with observed progress. Only independently corrected words can earn
// that wording, and delayed assessments must not reveal the answers early.
export function practiceHighlight(recap: PracticeRecap | null, completedActivity?: RoomActivity) {
  if (!recap) return null;
  if (recap.result.assessment || recap.result.unitTest) {
    if (!recap.wrongs.length) return null;
    return {
      title: '再试试这 ' + recap.wrongs.length + ' 个词',
      tip: '先对照答案读一遍，再合上答案自己写。加练不改这次成绩。',
    };
  }
  const { total, correct } = recap.result;
  const corrected = recap.evidenceVersion === 2 ? recap.corrected : [];
  const missed = recap.wrongs.find(item => recap.correctedIds?!recap.correctedIds.includes(item.wordId):!corrected.includes(item.spelling)) || recap.wrongs[0];
  const title = correct===total&&total>0&&recap.first?.hinted===total ? '跟着提示完成了 '+total+' 个词！' : correct === total ? '第一遍就全答对了！'
    : corrected.length ? '再试时自己改对 ' + corrected.length + ' 词 · ' + corrected.slice(0,3).join('、')
    : '这一组练完了 ' + total + ' 个词';
  let tip = '';
  if (missed && missed.meaning && missed.spelling && missed.meaning.length <= 24 && missed.spelling.length <= 24) {
    tip = missed.exercise === 'read' || missed.exercise === 'listen'
      ? '过一会儿，试着说出「' + missed.spelling + '」的意思。'
      : '过一会儿，试着拼出「' + missed.meaning + '」的英文。';
  } else if (correct === total && recap.roomActivity && recap.roomActivity === completedActivity) {
    tip = recap.roomActivity === 'room-water' ? '还记得「给小苗浇水」用英语怎么说吗？'
      : recap.roomActivity === 'room-share' ? '还记得「和宠物分享草莓」用英语怎么说吗？'
      : '你在小屋里用过这些词了。还记得哪一句英语？';
  } else if (correct === total && !recap.roomActivity && !recap.first?.independent && recap.first?.choice) {
    tip = '已经认出来了。下次试试合上选项，自己拼一遍。';
  } else if (correct === total) {
    tip = recap.roomActivity ? '去小屋试试刚学会的词吧。' : '挑一个喜欢的词，试着说一句话。';
  } else {
    tip = '挑一个没记牢的词，读一遍，再试一次。';
  }
  return { title, tip };
}

export function retestAction(recap: PracticeRecap | null) {
  if (recap && (recap.result.assessment || recap.result.unitTest)) {
    const count=recap.wrongs.filter(w=>!w.unavailable).length;
    return { focus: 'rewrite' as const, label: count?'再默写 ' + count + ' 个词':'这些词已调整，请从当前单元练习' };
  }
  return { focus: undefined, label: '重测这些错词' };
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
