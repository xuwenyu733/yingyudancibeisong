import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { Prisma, PracticeSession } from '@prisma/client';
import { createHash } from 'crypto';
import type { ChildProfile } from '../domain/types';
import type { PrismaService } from '../prisma/prisma.service';
import { shanghaiDate } from '../common/day';
import { gradedUsage, schoolUsage, toPublicWord } from '../common/word';
import { readStudyQuestions, readUnitPaper, readStoredResult, type StoredResult } from './saved-practice';
import { judgeZhToEn } from './answer-judge';
import type { AnswerDto } from './dto/submit-session.dto';

const PREFIX = 'unit-test:';
const MAX_QUESTIONS = 40;
type TestWord = { audioUrl?:string;id: string; meaning: string; spelling: string; usageCue?: string; alternatives?: string[] };
type Paper = { title: string; unitId: string; questions: TestWord[] };

// The database primary key is also the reservation. A refresh, another tab or
// a second device gets the same paper. Never trust a client-side "finished" flag.
function sessionKey(childId: string, unitId: string) {
  const hex = createHash('sha256').update(JSON.stringify([PREFIX, childId, unitId])).digest('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), '4' + hex.slice(13, 16), 'a' + hex.slice(17, 20), hex.slice(20, 32)].join('-');
}

export const isUnitTest = (mode: string) => mode.startsWith(PREFIX);

export async function unitTestSummary(db: PrismaService, childId: string) {
  const rows = await db.practiceSession.findMany({
    where: { childId, mode: { startsWith: PREFIX } },
    select: { mode: true, result: true },
  });
  type Summary = {status:'done';correct:number;total:number;day:string} | {status:'started'};
  const items = new Map<string, Summary>();
  for (const {mode,result} of rows) {
    let score: StoredResult | null;
    try { score = result ? readStoredResult(result) : null; }
    catch (error) {
      // A single damaged receipt must not take down the entire textbook menu.
      if (!(error instanceof ConflictException)) throw error;
      continue;
    }
    items.set(mode.slice(PREFIX.length), score
      ? { status: 'done', correct: score.correct, total: score.total, day: score.day }
      : { status: 'started' });
  }
  return items;
}

export const EXTRA_PREFIX = 'unit-extra:';

// Supplementary practice is separate from the single, immutable formal score.
// Count different active learned words, even after simultaneous retries, and
// never include the key of a remaining item in the completed-test response.
export async function unitCoverage(db: Prisma.TransactionClient, childId: string, unitId: string,
  tested?: readonly TestWord[], submitted: readonly TestWord[] = []) {
  if (!tested) {
    const prior = await db.practiceSession.findUnique({ where: { id:sessionKey(childId,unitId) } });
    if (!prior?.result || prior.childId !== childId || prior.mode !== PREFIX + unitId) {
      throw new BadRequestException('请先完成本单元测试。');
    }
    tested = readUnitPaper(prior.questions).questions;
  }
  const [current, supplements] = await Promise.all([
    db.word.findMany({
      where:{ unitId, retired:false, reviewStates:{ some:{childId} } },
      orderBy:[{sortOrder:'asc'},{id:'asc'}],
    }),
    db.practiceSession.findMany({
      where:{childId,mode:EXTRA_PREFIX+unitId,result:{not:null}}, select:{questions:true},
    }),
  ]);
  const identity = (word: TestWord) => JSON.stringify([word.id,word.spelling,word.meaning]);
  const paper = new Set(tested.map(identity));
  const extra = new Set(submitted.map(identity));
  for (const row of supplements) {
    for (const w of readStudyQuestions(row.questions)) extra.add(identity(w));
  }
  const outside = current.filter(w => !paper.has(identity(w)));
  const waiting = outside.filter(w => !extra.has(identity(w)));
  return { waiting,current, coverage: {
    unitId, total:current.length, tested:current.length - outside.length,
    extra:outside.length - waiting.length, remaining:waiting.length,
  } };
}

async function packet(db: PrismaService, row: PracticeSession, child: ChildProfile, unitId: string) {
  if (row.childId !== child.id || row.mode !== PREFIX + unitId) throw new NotFoundException('没有找到这份单元测试');
  const { title, questions } = readUnitPaper(row.questions);
  const checked=row.result?await unitCoverage(db,child.id,unitId,questions):undefined;
  const score=row.result?readStoredResult(row.result):undefined;
  const old=score?.unitTest as {wrongs:(TestWord & {wordId:string})[]}|undefined;
  const examResults=old&&checked?{unitTest:{...old,wrongs:old.wrongs.map(item=>({
    ...item,...(!checked.current.some(word=>word.id===item.wordId && word.spelling===item.spelling && word.meaning===item.meaning)
      ? {unavailable:true}:{}),
  }))}}:{};
  return {
    childId: child.id, sessionId: row.id, grade: child.grade, title, unitTest: true,
    // Keep answers, phonetics and example sentences on the server until grading.
    words: row.result ? [] : questions.map(({ id, meaning, usageCue }) => ({
      id, unitId, meaning, usageCue, spelling: '', phonetic: '', example: '', exercise: 'write', skill: 'spelling',
    })),
    ...(score&&checked ? { completedTest: { ...score, ...examResults,
      ...(checked.coverage.tested!==score.total?{archivedScore:true}:{}), coverage:checked.coverage } } : {}),
  };
}

export async function openUnitTest(db: PrismaService, child: ChildProfile, unitId: string) {
  const id = sessionKey(child.id, unitId);
  const prior = await db.practiceSession.findUnique({ where: { id } });
  if (prior) return packet(db, prior, child, unitId);
  const unit = await db.unit.findUnique({
    where: { id: unitId },
    select: {
      title: true,
      words: {
        where: { retired: false }, orderBy: [{sortOrder:'asc'}, { id: 'asc' }],
        select: { id: true, spelling: true, meaning: true, example: true,
          reviewStates: { where: { childId: child.id }, select: { wordId: true } } },
      },
    },
  });
  if (!unit?.words.length) throw new NotFoundException('这个单元还没有可测试的单词。');
  const left = unit.words.filter(item => !item.reviewStates.length).length;
  if (left) throw new ConflictException('再学 ' + left + ' 个新词，就能做这次单元测试。');
  const meanings = new Map<string, string[]>();
  for (const { spelling, meaning } of unit.words) {
    const group = meanings.get(meaning) ?? [];
    group.push(spelling);
    meanings.set(meaning, group);
  }
  const questions = unit.words.map(({ id: wordId, spelling, meaning, example }) => ({
    id: wordId, spelling, meaning, usageCue: schoolUsage({ id: wordId, spelling, meaning, example }),
    audioUrl:toPublicWord({id:wordId,unitId,spelling,meaning,example,phonetic:''}).audioUrl,
    alternatives: meanings.get(meaning)?.filter(value => value !== spelling),
    ...(meanings.get(meaning)!.length>1?{usageCue:'本题目标以 '+spelling[0]+' 开头，共 '+spelling.length+' 个字符'+(schoolUsage({id:wordId,spelling,meaning,example})?' · '+schoolUsage({id:wordId,spelling,meaning,example}):''),alternatives:[]}:{}),
    rank: createHash('sha256').update(JSON.stringify([id, wordId])).digest('hex'),
  })).sort((a, b) => a.rank.localeCompare(b.rank)).slice(0, MAX_QUESTIONS)
    .map(({ id, spelling, meaning, usageCue, alternatives, audioUrl }) => ({ id, spelling, meaning, usageCue, alternatives, audioUrl }));
  const paper: Paper = { unitId, title: '单元测试 · ' + unit.title, questions };
  const row = await db.practiceSession.upsert({
    where: { id }, update: {},
    create: { id, childId: child.id, mode: PREFIX + unitId, questions: JSON.stringify(paper) },
  });
  return packet(db, row, child, unitId);
}

export async function gradeUnitTest(db: Prisma.TransactionClient, row: PracticeSession, answers: AnswerDto[], dailyLimit: number, now: Date) {
  const { questions, title, unitId } = readUnitPaper(row.questions);
  if (!questions.length || answers.length !== questions.length) throw new BadRequestException('请先完成全部测试题。');
  const checked=await unitCoverage(db,row.childId,unitId,questions);
  const wrongs = questions.flatMap((word, index) => {
    const answer = answers[index];
    if (answer.wordId !== word.id || !answer.answer?.trim() || answer.assisted || answer.readingFallback) {
      throw new BadRequestException('测试题目或答案不完整，请回到原来的测试。');
    }
    return judgeZhToEn(answer.answer, word.spelling, word.alternatives, word.meaning, true) ? [] : [{
      wordId: word.id, spelling: word.spelling, meaning: word.meaning,audioUrl:(word as TestWord).audioUrl,
      ...(!checked.current.some(w=>w.id===word.id&&w.meaning===word.meaning&&w.spelling===word.spelling)?{unavailable:true}:{}),
      ...gradedUsage(word, answer.answer),
      exercise: 'write' as const, userAnswer: answer.answer.trim(),
    }];
  });
  // Assessment is separate from a learning attempt. Do not double-count words,
  // rewrite the spaced schedule or pay another set of rewards.
  const total = questions.length, correct = total - wrongs.length, day = shanghaiDate(now);
  const result = {
    day, total, correct, accuracy: Math.round(100 * correct / total), mode: 'review' as const,
    unitSubmittedAt: now.toISOString(),
    coverage: checked.coverage,
    ...(checked.coverage.tested!==total?{archivedScore:true}:{}),
    unitTest: { unitId, title, wrongs }, independentCorrect: correct, earnedPoints: 0, retryWords: wrongs.length,
    dailyLimit, studiedToday: await db.studyAttempt.count({ where: { childId: row.childId, day, diagnosticOnly: false, recallAssessment: false } }),
  };
  await db.practiceSession.update({ where: { id: row.id }, data: { result: JSON.stringify(result) } });
  return result;
}
