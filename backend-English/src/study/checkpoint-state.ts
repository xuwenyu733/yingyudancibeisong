import { BadRequestException, ConflictException } from '@nestjs/common';
import type { ParentUser } from '../domain/types';
import type { PracticeSession, Prisma, StudyCheckpoint } from '@prisma/client';
import type { StudyCheckpointDto } from './dto/study-checkpoint.dto';
import type { AnswerDto, SubmitSessionDto } from './dto/submit-session.dto';
import { readSavedCheckpoint, readStudyQuestions, readUnitPaper } from './saved-practice';
import { isUnitTest } from './unit-test';

type Step = { word: number; retry: boolean; round?: number; exercise?: string; streak?: number };
type WordSnapshot = { id:string; unitId:string; meaning:string; usageCue?:string; timeWindowClosesAt?:string };
type UnknownFields = Record<string, unknown>;
const formats = ['read','listen','spell','write','context','dictation','tiles'];
const packs = ['garden-v1','science-v1','balcony-v1','garden-to-kitchen-v1','plant-notes-v1','plant-evidence-v1'];
const focusValues = ['','today','recall','recall30','mistakes','dictation','tiles','unitTest','unitExtra','learned','units','rewrite','listenSkill','readSkill','buildSkill','writeSkill','useSkill'];

function invalid(): never { throw new BadRequestException('这份续学进度不完整，请在原设备上继续。'); }
export function changed(): never { throw new ConflictException({code:'CHECKPOINT_CHANGED',message:'另一台设备已更新这组练习。'}); }
function record(item:unknown): UnknownFields {
  if (!item || typeof item !== 'object' || Array.isArray(item)) invalid();
  return item as UnknownFields;
}
function integer(item:unknown, limit:number): number {
  if (typeof item !== 'number' || !Number.isInteger(item) || item < 0 || item > limit) invalid();
  return item;
}
function text(item:unknown, max=200): string {
  if (typeof item !== 'string' || item.length > max || Array.from(item).some(c => c.charCodeAt(0) < 32)) invalid();
  return item;
}
function oneOf(item: unknown, values: string[]) {
  const value = text(item);
  return values.includes(value) ? value : invalid();
}

// Always rebuild the packet from the issued questions. In particular, a
// learner cannot use the resume API to see answers to an ungraded paper.
export function checkpointPaper(session: Pick<PracticeSession,'questions'|'mode'>) {
  const unitTest = isUnitTest(session.mode);
  const days = session.mode === 'recall' ? 7 : session.mode === 'recall30' ? 30 : undefined;
  const paper = unitTest ? readUnitPaper(session.questions) : undefined;
  const questions: WordSnapshot[] = paper
    ? paper.questions.map(q => ({ ...q, unitId:paper.unitId })) : readStudyQuestions(session.questions);
  const words = unitTest || days ? questions.map(q => ({
    id:q.id, unitId:q.unitId, meaning:q.meaning, usageCue:q.usageCue,
    timeWindowClosesAt:q.timeWindowClosesAt, spelling:'', phonetic:'', example:'', exercise:'write', skill:'spelling',
  })) : questions;
  return { words, unitTest:unitTest || undefined, assessmentDays:days, title:paper?.title };
}

function validatedRoute(route:string, mode:string, words:WordSnapshot[]) {
  const match = /^(normal|review)\|([a-zA-Z0-9_.-]{0,128})\|([a-zA-Z0-9]*)\|([a-zA-Z0-9_,.-]*)(?::group:([1-9]\d{0,3}))?(?::sample:([a-z0-9-]+))?$/.exec(route);
  if (!match || match[0] !== route || !focusValues.includes(match[3])) invalid();
  const [, direction, unit, focus, ids, group, pack] = match;
  if ((focus === 'unitTest') !== isUnitTest(mode) || (isUnitTest(mode) && (mode !== 'unit-test:' + unit || direction !== 'normal' || ids || group || pack))) invalid();
  if ((focus === 'recall' || focus === 'recall30' || mode === 'recall' || mode === 'recall30') && mode !== focus) invalid();
  if ((focus === 'unitExtra') !== mode.startsWith('unit-extra:') ||
      (focus === 'unitExtra' && (mode !== 'unit-extra:' + unit || direction !== 'review' || ids || group || pack))) invalid();
  if (focus.endsWith('Skill') && (direction !== 'review' || mode !== 'review' || unit || ids || group || pack)) invalid();
  if (unit && words.some(w=>w.unitId !== unit)) invalid();
  if (ids && (ids.split(',').length > 40 || ids.split(',').some(id=>!id || id.length>128))) invalid();
  if (pack && !packs.slice(2).includes(pack)) invalid();
  return { pack, dailyPractice:focus === 'today' };
}

export function validateCheckpoint(dto: StudyCheckpointDto, session: PracticeSession) {
  const {state, route} = dto;
  if (JSON.stringify(state).length > 64000) invalid();
  const paper = checkpointPaper(session);
  const { words } = paper;
  const assessment = !!(paper.unitTest || paper.assessmentDays);
  const { pack, dailyPractice } = validatedRoute(route, session.mode, words);
  if (!Array.isArray(state.steps) || state.steps.length < words.length ||
    state.steps.length > (assessment ? 1 : 5) * words.length) invalid();
  const cursor = integer(state.cursor, state.steps.length-1);
  const picked = text(state.picked ?? '');
  let first = 0, answered = 0;
  const retries = new Map<number, number>();
  const steps:Step[] = state.steps.map((v,i)=>{
    const s = record(v);
    const word = integer(s.word,words.length-1);
    if (s.retry === false) {
      if (word !== first++) invalid();
      if (i<cursor || (i===cursor && picked)) answered++;
      return {word,retry:false};
    }
    const round = (retries.get(word) ?? 0)+1;
    if (s.retry !== true || word >= answered || assessment || round > 4) invalid();
    retries.set(word,round);
    return { word, retry:true, round, exercise:oneOf(s.exercise,formats), streak:integer(s.streak ?? 0,4) };
  });
  if (first !== words.length || !Array.isArray(state.answers) || state.answers.length !== answered) invalid();
  const answers = state.answers.map((v,i)=>{
    const a = record(v);
    if (a.wordId !== words[i].id || !text(a.answer).trim()) invalid();
    return { wordId:words[i].id, answer:text(a.answer), assisted:a.assisted === true || undefined,
      readingFallback:a.readingFallback === true || undefined };
  });
  const step = steps[cursor];
  if (picked && !step.retry && answers[step.word]?.answer !== picked) invalid();
  const corrections = state.corrections ?? [];
  if (!Array.isArray(corrections) || corrections.length > steps.length - first) invalid();
  const typed = text(state.typed ?? '');
  const tileIds = state.tileIds;
  if (tileIds !== undefined && (!Array.isArray(tileIds) || tileIds.length !== typed.length ||
      tileIds.some(v=>!Number.isInteger(v) || v < -1 || v > 500))) invalid();
  const courseId = state.courseId ? oneOf(state.courseId,packs) : undefined;
  if (pack !== undefined && pack !== courseId) invalid();
  const receipt = state.sourceReceipt;
  return {
    steps, cursor, picked, typed, tileIds, answers, courseId, dailyPractice,
    title:paper.title || text(state.title,128), correct:!assessment && state.correct === true,
    sourceReceipt:typeof receipt === 'string' && /^[a-f0-9-]{36}$/i.test(receipt) ? receipt : undefined,
    corrections:corrections.map(c=>{
      const a = record(c);
      if (!words.some(w=>w.id === a.wordId)) invalid();
      return {wordId:text(a.wordId,128), exercise:a.exercise ? oneOf(a.exercise,formats) : undefined,
        support:oneOf(a.support,['independent','choice','hint','reading'])};
    }),
    activeMilliseconds:integer(Math.round(Number(state.activeMilliseconds ?? 0)),14400000),
    assisted:state.assisted === true, previewOpen:!assessment && state.previewOpen === true,
    initialHint:state.initialHint === true, listeningRestored:state.listeningRestored === true,
    readingFallbackNow:state.readingFallbackNow === true,
  };
}

// A lost acknowledgement may be replayed, but a stale device cannot replace
// the first answer already received from the same child on another device.
export function assertPrefix(previous: StudyCheckpoint, answers: AnswerDto[], cursor?: number) {
  const before = readSavedCheckpoint(previous.state);
  if ((cursor !== undefined && cursor < (before.cursor ?? 0)) || before.answers.some((row,i)=>{
    const next = answers[i];
    return !next || next.wordId !== row.wordId || next.answer?.trim() !== row.answer?.trim() ||
      !!next.assisted !== !!row.assisted || !!next.readingFallback !== !!row.readingFallback;
  })) changed();
}

// Called inside the grading transaction, after reserving the session. Closing
// the draft, the immutable receipt, skill changes and credit all commit together.
export async function closeCheckpoint(db:Prisma.TransactionClient,session:PracticeSession,dto:SubmitSessionDto,parent:ParentUser) {
  // The embedded standalone mobile worker has no network identity.
  if (!parent.deviceId && !parent.openid?.startsWith('family_') && !parent.authRevision) return;
  const sessionId=session.id;
  const previous=await db.studyCheckpoint.findUnique({where:{sessionId}});
  if (previous) {
    if (dto.syncVersion !== undefined && previous.version !== dto.syncVersion) changed();
    assertPrefix(previous,dto.answers);
  } else if (dto.syncVersion) changed();
  if (!previous && !parent.deviceId) return;
  const finishedAt=new Date();
  const prior: UnknownFields = previous ? readSavedCheckpoint(previous.state) : {};
  const state=JSON.stringify({
    title:prior.title || '上次练习',answers:dto.answers.map(({wordId,answer,assisted,readingFallback})=>({wordId,answer,assisted,readingFallback})),
    courseId:prior.courseId,dailyPractice:prior.dailyPractice,corrections:prior.corrections,
  });
  await db.studyCheckpoint.upsert({
    where:{sessionId},
    create:{sessionId,version:1,route:'',editId:'finished',state,updatedAt:finishedAt,finishedAt},
    update:{version:{increment:1},editId:'finished',state,updatedAt:finishedAt,finishedAt},
  });
}
