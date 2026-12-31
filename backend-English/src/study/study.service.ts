import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { shanghaiDate } from '../common/day';
import { PrismaService } from '../prisma/prisma.service';
import { EXTRA_PREFIX, gradeUnitTest, isUnitTest, openUnitTest, unitCoverage } from './unit-test';
import { StartPracticeDto } from './dto/start-practice.dto';
import { contextTarget, judgeZhToEn } from './answer-judge';
import { gradedUsage, toPublicWord } from '../common/word';
import {
  AttemptRecord,
  ParentUser,
  PublicStudyWord,
  toPublicChild,
} from '../domain/types';
import { WalletService } from '../economy/wallet.service';
import { StudyQueries } from './study-queries';
import { readStoredResult, readStudyQuestions } from './saved-practice';
import { closeCheckpoint } from './checkpoint-state';
import { chooseExercises } from './exercise-plan';
import { isSkillFocus, trainingPacket } from './skill-training';
import { DataStore } from '../store/data.store';
import { SubmitSessionDto } from './dto/submit-session.dto';
import { ContextEvidenceDto, ROOM_LESSON_STEPS } from './dto/context-evidence.dto';
import { endOfShanghaiDay, Rating } from './srs';
import { recentPace } from './recall-pace';
import { recentUnitTest, unitExposures } from './unit-exposure';
import { dailyRecommendation } from './review-pace';

import {
  ASSESSMENT_DAYS, AssessmentDays, DAY_MS, Exercise, LearningSkill,
  dueAssessmentCohort, exposureGapSeconds, identifyError,
  openAssessmentWindow, skillFor, updateSkill, independentRecall, reviewEvidence, makeContextPrompt,
} from './learning-evidence';

type PracticeWord = PublicStudyWord & {
  exercise: Exercise;
  skill?: LearningSkill;
  contextPrompt?: string;
  contextAnswer?:string;
  showSpellingHint?: boolean;
  timeWindowClosesAt?: string;
  freshContext?: boolean;
};

function practiceBatchSize(grade: number) {
  return grade <= 2 ? 5 : grade <= 6 ? 8 : 10;
}

@Injectable()
export class StudyService {
  constructor(
    private readonly store: DataStore,
    private readonly wallet: WalletService,
    private readonly prisma: PrismaService,
    private readonly queries: StudyQueries,
  ) {}

  async home(parent: ParentUser, now = new Date()) {
    const plan = await this.today(parent, now);
    if (!plan.child) return plan;
    // The shelf shares units across grades and contains short subsets. Match the
    // same active words and review state as start(), without creating sessions.
    const grade = plan.child.grade;
    const units = [
      ...(grade <= 6 ? ['original-g2-home-v1-garden'] : []),
      ...(grade >= 4 ? ['original-g7-science-v1-observe'] : []),
    ];
    const words = await this.prisma.word.findMany({
      where: { unitId: { in: units }, retired: false },
      select: { id: true, unitId: true, reviewStates: { where: { childId: plan.child.id }, select: { wordId: true } } },
      orderBy: [{sortOrder:'asc'}, { id: 'asc' }],
    });
    const courseWords = words.map(({ id, unitId, reviewStates }) => ({ id, unitId, review: reviewStates.length > 0 }));
    return { ...plan, courseWords };
  }

  async today(parent: ParentUser, now = new Date()) {
    const day = shanghaiDate(now);
    const child = await this.currentChild(parent);
    const textbooks = await this.store.listTextbooks();
    const studiedToday = child ? await this.store.countToday(child.id, day, false) : 0;
    const [recallTotal, recall30Total] = child
      ? await Promise.all(ASSESSMENT_DAYS.map(days => this.prisma.reviewState.count({
          where: this.recallScope(child.id, days, now),
        })))
      : [0, 0];
    const recallReady = Math.min(5, recallTotal);
    const recall30Ready = Math.min(5, recall30Total);

    if (!child) {
      const fallback = textbooks[0];
      return {
        needChild: true,
        day,
        recallReady,
        recall30Ready,
        child: null,
        textbook: fallback ? { id: fallback.id, name: fallback.name } : null,
        unit: null,
        words: [] as PublicStudyWord[],
        studiedToday,
        dailyLimit: this.store.limits.defaultDaily,
        remaining: this.store.limits.defaultDaily,
        newLimit: this.store.limits.defaultDaily,
        newRemaining: this.store.limits.defaultDaily,
        reviewLimit: 40,
        reviewDue: 0,
        reviewBacklog: 0,
        newBatchSize: 0,
        reviewRemaining: 40,
        streak: 0,
      };
    }

    const newLimit = this.store.resolveDailyNewLimit(child);
    const load = await this.store.reviewLoad(child, day);
    const { reviewLimit, introduced: introducedToday, reviewed: usedToday, due: totalDue } = load;
    const newRemaining = Math.max(0, newLimit - introducedToday);
    const suggestedNew = dailyRecommendation(newLimit, introducedToday, load.capacity, child.paceWithReviews);

    const book =
      (child.textbookId
        ? textbooks.find((item) => item.id === child.textbookId)
        : undefined) ??
      textbooks.find(
        (item) => item.grade === child.grade && item.volume === '上册',
      ) ??
      textbooks.find((item) => item.grade === child.grade) ??
      undefined;
    const units = book ? await this.store.listUnits(book.id) : [];

    const reviewSlots = Math.max(0, reviewLimit - usedToday);
    // The daily shortcut follows the suggestion. Unit selection and the
    // server's settlement budget continue to use the parent's full limit.
    const [reviewWords, nextUnit] = await Promise.all([
      this.queries.due(child.id, day, reviewSlots),
      this.queries.nextUnit(child.id, units.map(item => item.id), Math.max(0, suggestedNew - introducedToday)),
    ]);
    const unit = nextUnit && units.find(candidate => candidate.id === nextUnit.id);
    const newWords = nextUnit?.words ?? [];

    // 今日任务先完成到期词，再补新词。
    const words = [...reviewWords, ...newWords];
    const remaining = newWords.length + reviewWords.length;

    return {
      needChild: false,
      day,
      nextReview: await this.nextScheduledReview(this.prisma, child.id, day),
      child: toPublicChild(child),
      textbook: book ? { id: book.id, name: book.name } : null,
      unit: unit ? { id: unit.id, title: unit.title, locked: false } : null,
      words,
      studiedToday,
      dailyLimit: newLimit,
      remaining,
      recallReady,
      recall30Ready,
      recallTotal, recall30Total,
      newLimit,
      suggestedNew,
      introducedToday,
      newRemaining,
      reviewLimit,
      reviewDue: reviewWords.length,
      reviewBacklog: Math.max(0, totalDue - reviewWords.length),
      reviewedToday: usedToday,
      reviewRemaining: reviewSlots,
      // A parent's daily goal is a total, not a single unbroken round.
      newBatchSize: Math.min(newWords.length, practiceBatchSize(child.grade)),
      streak: await this.store.streak(child.id, day),
    };
  }

  private async nextScheduledReview(db: Prisma.TransactionClient, childId: string, today: string) {
    const parameters = { childId, word: { retired: false } };
    const first = await db.reviewState.findFirst({
      where: { ...parameters, nextReviewAt: { gt: endOfShanghaiDay(today) } },
      orderBy: { nextReviewAt: 'asc' },
      select: { nextReviewAt: true },
    });
    if (!first) return undefined;

    const day = shanghaiDate(first.nextReviewAt);
    const count = await db.reviewState.count({
      where: {
        ...parameters,
        nextReviewAt: { gte: new Date(day + 'T00:00:00+08:00'), lte: endOfShanghaiDay(day) },
      },
    });
    return count ? { day, count } : undefined;
  }

  async review(parent: ParentUser, day = shanghaiDate()) {
    const child = await this.currentChild(parent);
    if (!child) return { needChild: true, child: null, words: [], optionalWords: [], totalWrong: 0 };
    const quota = await this.store.reviewLoad(child,day);
    const reviewRemaining = Math.max(0,quota.reviewLimit-quota.reviewed);
    const [due, mistakes, optional] = await Promise.all([
      this.queries.due(child.id, day, reviewRemaining), this.queries.wrong(child.id), this.queries.optional(child.id, day),
    ]);
    const missed = new Set(mistakes.map(word => word.id));
    return {
      needChild: false,
      child: toPublicChild(child),
      reviewRemaining, totalDue:quota.due, mistakeWords:mistakes,
      words: due.length || quota.due>0 ? due : mistakes.slice(0, Math.min(20,reviewRemaining)).map(word => ({ ...word, queueKind: 'review' as const })),
      optionalWords: optional.filter(word => !missed.has(word.id)),
      totalWrong: mistakes.length,
    };
  }

  async learned(parent: ParentUser, unitId: string) {
    const child = await this.currentChild(parent);
    if (!child) throw new NotFoundException('请先选择孩子档案。');
    return { childId: child.id, items: await this.queries.learned(child.id, unitId) };
  }

  async start(parent: ParentUser, dto: StartPracticeDto) {
    const now = new Date();
    const child = await this.currentChild(parent);
    if (!child) throw new BadRequestException('请先创建孩子档案');
    await this.store.requireActiveLearning(parent.id,child.id);
    if (dto.focus === 'units' && (!dto.unitId || dto.mode === 'review')) throw new BadRequestException('请选择要学习的单元。');
    if (isSkillFocus(dto.focus)) {
      if (dto.mode !== 'review' || dto.unitId || dto.wordIds || dto.group !== undefined) {
        throw new BadRequestException('请从专项练习重新选择一种练习。');
      }
      const drill = await trainingPacket(this.prisma, child.id, dto.focus, now);
      if (!drill.words.length) throw new BadRequestException(dto.focus === 'useSkill'
        ? '近期学过的词还没有可练的完整例句，先学几个词或试试“写”。'
        : '先完成一组单词学习，再来练习。');
      const load = await this.store.reviewLoad(child, shanghaiDate(now));
      const creditable = Math.min(drill.words.length, Math.max(0, load.reviewLimit - load.reviewed));
      return this.savePractice(child, 'review', drill.title, drill.words, undefined, creditable);
    }
    if (dto.focus === 'unitExtra') {
      if (dto.mode !== 'review' || !dto.unitId || dto.wordIds || dto.group !== undefined) {
        throw new BadRequestException('请从单元成绩进入补练。');
      }
      const { waiting } = await unitCoverage(this.prisma,child.id,dto.unitId);
      if (!waiting.length) throw new BadRequestException('本单元的未测词已经全部练过了。');
      const selected = waiting.slice(0, practiceBatchSize(child.grade));
      const load = await this.store.reviewLoad(child, shanghaiDate(now));
      return this.savePractice(child, EXTRA_PREFIX + dto.unitId, '补练未测词 · 不改测试成绩',
        selected.map(w=>({...toPublicWord(w),queueKind:'review',box:0,nextReviewAt:null,exercise:'write',skill:'spelling'})),
        undefined,Math.min(selected.length,Math.max(0,load.reviewLimit-load.reviewed)));
    }
    if (dto.focus === 'unitTest') {
      if (!dto.unitId || dto.wordIds !== undefined || dto.group !== undefined || dto.mode === 'review') {
        throw new BadRequestException('请从单元入口开始完整测试。');
      }
      return openUnitTest(this.prisma, child, dto.unitId);
    }
    if (dto.focus === 'recall' || dto.focus === 'recall30') {
      const days: AssessmentDays = dto.focus === 'recall30' ? 30 : 7;
      const eligible = await this.recallWords(child.id, days, now);
      return this.savePractice(
        child, dto.focus, days === 7 ? '七天记忆小测' : '三十天记忆小测',
        eligible.map(({ word, box, createdAt }) => ({
          ...toPublicWord(word), queueKind: 'review', box, nextReviewAt: null,
          exercise: 'write', skill: 'spelling', showSpellingHint: false,
          timeWindowClosesAt: new Date(openAssessmentWindow(createdAt, days).close).toISOString(),
        })),
        days,
      );
    }
    // Post-assessment spelling practice is a regular review. It never
    // reopens the paper, alters its score or relies on the client for the key.
    if (dto.focus === 'rewrite') {
      if (dto.mode !== 'review' || !dto.wordIds?.length || dto.group !== undefined) {
        throw new BadRequestException('请从已完成的小测或单元测试选择要再写的词。');
      }
      const items = await this.queries.retest(child.id, dto.wordIds, dto.unitId);
      const remaining=await this.reviewBudget(child);
      return this.savePractice(child, 'review', '错词再默写',
        items.map(word => ({ ...word, exercise: 'write', skill: 'spelling', showSpellingHint: false })),undefined,Math.min(items.length,remaining));
    }
    const mode = dto.mode ?? 'normal';
    const today = await this.today(parent, now);
    const availableReviews = today.reviewRemaining;
    let words: PublicStudyWord[] = today.words;
    let title = today.unit?.title ?? '今日练习';
    if (dto.focus === 'learned' || dto.focus === 'dictation' || dto.focus === 'tiles') {
      if (!dto.unitId || mode !== 'review') throw new BadRequestException('请先选择学过的单元。');
      const practice = dto.focus;
      const learned = await this.queries.learned(child.id, dto.unitId);
      const ids = dto.wordIds?.length ? new Set(dto.wordIds) : null;
      const offset = (dto.group ?? 0) * 20;
      const selected = learned.filter(word => !ids || ids.has(word.id)).slice(offset, offset + 20);
      if (practice !== 'learned') {
        return this.savePractice(child, 'review', practice === 'tiles' ? '听音拼词' : '单词听写',
          selected.map(word => ({ ...word, exercise: practice==='tiles' && new Set(word.spelling.toLowerCase().replace(/[^a-z0-9]/g,'')).size<2?'dictation':practice, skill: 'spelling' })),
          undefined, Math.min(availableReviews,selected.length));
      }
      words = selected;
      title = '复习学过的单词';
    } else if (mode === 'review' && dto.focus === 'today') {
      words = words.filter(word => word.queueKind === 'review' && (!dto.unitId || word.unitId === dto.unitId) &&
        (!dto.wordIds?.length || dto.wordIds.includes(word.id))).slice(0, 3);
      title = words.length ? `先复习 ${words.length} 个词` : '到期复习';
    } else if (mode === 'review' && !dto.focus && dto.wordIds !== undefined) {
      words = await this.queries.retest(child.id, dto.wordIds, dto.unitId);
      // This request also comes from learned cards and can contain words
      // answered correctly. Only the explicit mistakes queue means wrong.
      title = '选词复习';
    } else if (mode === 'review') {
      const onlyMistakes = dto.focus === 'mistakes';
      const picked = !!dto.unitId || !!dto.wordIds?.length;
      const due = onlyMistakes ? [] : picked ? await this.queries.due(child.id, today.day, 40)
        : today.words.filter(word => word.queueKind === 'review');
      const [mistakes, optional] = await Promise.all([
        picked || !due.length ? this.queries.wrong(child.id) : [],
        picked && !onlyMistakes ? this.queries.optional(child.id, today.day, dto.unitId) : [],
      ]);
      const selectedMistakes = !picked && !onlyMistakes ? mistakes.slice(0, 20) : mistakes;
      const candidates = new Map([...due, ...selectedMistakes.map(word => ({ ...word, queueKind: 'review' as const })), ...optional]
        .map(word => [word.id, word]));
      words = [...candidates.values()].filter((word) => (!dto.unitId || word.unitId === dto.unitId) &&
        (!dto.wordIds?.length || dto.wordIds.includes(word.id))).slice(0, onlyMistakes?20:availableReviews);
      title = onlyMistakes ? '错词专练' : dto.unitId ? '单元复习' : dto.wordIds?.length ? '错词重测' : due.length ? '到期复习' : '错词复习';
    } else if (dto.unitId) {
      const unit = await this.store.findUnit(dto.unitId);
      if (!unit) throw new NotFoundException('单元不存在');
      const known = await this.store.listKnownWordIds(child.id, unit.id);
      let remainingReview = availableReviews;
      let remainingNew = today.newRemaining;
      const selectedWordIds = dto.wordIds && new Set(dto.wordIds);
      words = [];
      for (const word of await this.store.listWords(unit.id)) {
        if (selectedWordIds && !selectedWordIds.has(word.id)) continue;
        const isReview = known.has(word.id);
        if (dto.focus === 'units' && isReview) continue;
        if (isReview ? remainingReview <= 0 : remainingNew <= 0) continue;
        if (isReview) remainingReview--; else remainingNew--;
        words.push({ ...toPublicWord(word), queueKind: isReview ? 'review' : 'new', box: 0, nextReviewAt: null });
      }
      title = unit.title;
    } else if (dto.focus === 'today' && (dto.mode === 'normal' || !today.reviewDue)) {
      // Today's two explicit buttons cannot silently switch between new and
      // review on a late response. Legacy requests keep review-first ordering.
      words = words.filter(word => word.queueKind === 'new').slice(0, today.newBatchSize);
    } else if (dto.focus === 'today' && today.reviewDue) {
      words = words.filter((word) => word.queueKind === 'review').slice(0, 3);
      title = `先复习 ${words.length} 个词`;
    }

    const limit = practiceBatchSize(child.grade);
    const quickBatch = dto.focus==='units' || mode==='review' && !dto.focus && !dto.wordIds?.length && !dto.unitId;
    const selected = words.slice(0, quickBatch ? limit : 40);
    const ids = selected.filter(word => word.queueKind === 'review').map(word => word.id);
    const [outcomes, history] = await Promise.all([
      ids.length ? this.prisma.wordSkillState.findMany({
        where: { childId: child.id, wordId: { in: ids } },
        select: { wordId: true, skill: true, independentStreak: true, dueAt: true, lastAt: true, lastError: true },
      }) : [],
      this.queries.recentFormats(child.id, ids),
    ]);
    const variant=selected.length===1 && selected[0].queueKind==='new'
      ? (await this.prisma.reviewState.count({where:{childId:child.id,fromArchive:false}})) : 0;
    const planned=chooseExercises(child.grade,selected,outcomes,today.day,history,variant);
    return this.savePractice(child,mode,title,planned,undefined,mode==='review'?Math.min(selected.length,availableReviews):undefined);
  }

  private async reviewBudget(child:Parameters<DataStore['reviewLoad']>[0]){
    const load=await this.store.reviewLoad(child,shanghaiDate());
    return Math.max(0,load.reviewLimit-load.reviewed);
  }

  private recallScope(childId: string, days: AssessmentDays, now: Date) {
    const assessed = days === 7 ? { recallAssessedAt: null } : { recall30AssessedAt: null };
    return { childId, ...assessed, word: { retired: false }, createdAt: dueAssessmentCohort(now, days) };
  }

  private recallWords(childId: string, days: AssessmentDays, now: Date) {
    return this.prisma.reviewState.findMany({
      where: this.recallScope(childId, days, now),
      orderBy: [{ createdAt: 'asc' }, { wordId: 'asc' }],
      take: 5,
      include: { word: true },
    });
  }

  private async savePractice(
    child: { id: string; grade: number },
    mode: string,
    title: string,
    questions: PracticeWord[],
    assessmentDays?: AssessmentDays,
    creditableReviews?: number,
  ) {
    const snapshot = { childId: child.id, grade: child.grade, title, words: questions, assessmentDays,
      ...(creditableReviews !== undefined ? { creditableReviews } : {}) };
    if (!questions.length) return { sessionId: '', ...snapshot };
    // Build the visible pool before issuing the lesson. A failed read must
    // not turn a lesson the child never opened into an exposure.
    const units = [...new Set(questions.map(question => question.unitId))];
    const choicePool = assessmentDays || questions.length >= 8 || units.length > 6 ||
      questions.every(q => q.exercise === 'tiles' || q.exercise === 'dictation') ? [] :
      await this.prisma.word.findMany({
        where: { unitId: { in: units }, retired: false },
        orderBy: [{sortOrder:'asc'}, { id: 'asc' }], take: 48,
        select: { unitId: true, spelling: true, meaning: true },
      });
    const id=randomUUID(), createdAt=new Date();
    const session=await this.prisma.$transaction(async db=>{
      const recallKey=assessmentDays?JSON.stringify([child.id,assessmentDays,questions.map(q=>[q.id,q.timeWindowClosesAt,q.meaning])]):null;
      if(recallKey){
        const existing=await db.practiceSession.findUnique({where:{recallKey}});
        if(existing&&!existing.result)return existing;
        if(existing?.result)throw new ConflictException('这批小测已完成，请返回首页查看最新成绩。');
      }
      if(!assessmentDays){
        const contexts=questions.filter(w=>w.contextPrompt).map(w=>'sentence:'+w.contextPrompt);
        const prior=contexts.length?await db.wordExposure.findMany({where:{childId:child.id,cue:{in:contexts}},select:{cue:true}}):[];
        const known=new Set(prior.map(r=>r.cue));
        for(const q of questions)if(q.freshContext&&known.has('sentence:'+q.contextPrompt))q.freshContext=false;
        const names=[...new Set([...contexts,...questions.map(w=>'card:'+w.id)])];
        // SQLite has a per-statement parameter budget. At most 40 questions
        // and 40 sentences share one short transaction with the paper.
        await db.wordExposure.deleteMany({where:{childId:child.id,cue:{in:names.filter(n=>n.startsWith('card:'))}}});
        const fresh=names.filter(k=>!known.has(k));
        if(fresh.length)await db.wordExposure.createMany({data:fresh.map(cue=>({childId:child.id,cue,issuedAt:createdAt,sessionId:id}))});
      }
      return db.practiceSession.create({data:{id,childId:child.id,mode,questions:JSON.stringify(questions),createdAt,recallKey}});
    });
    if (!assessmentDays) return { sessionId: session.id, ...snapshot, choicePool };
    // The client never receives ungraded keys.
    return {
      ...snapshot, sessionId: session.id,
      words: questions.map(({ id, unitId, meaning, usageCue, exercise, skill, timeWindowClosesAt }) => ({
        id, unitId, meaning, usageCue, exercise, skill, timeWindowClosesAt, spelling: '', phonetic: '', example: '',
      })),
    };
  }

  async submit(parent: ParentUser, dto: SubmitSessionDto) {
    const canonical = dto.answers.map((answer) => {
      const entry = [answer.wordId, answer.answer?.trim(), answer.rating ?? null];
      if (answer.readingFallback) entry.push('reading');
      if (answer.assisted) entry.push('assisted');
      return entry;
    });
    const answerHash = createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
    return this.prisma.$transaction(async (db) => {
      const reservation = await db.practiceSession.updateMany({
        where: { id: dto.sessionId, child: { parentId: parent.id }, answerHash: null },
        data: { answerHash },
      });
      const session = await db.practiceSession.findFirst({
        where: { id: dto.sessionId, child: { parentId: parent.id } },
        include: { child: true },
      });
      if (!session) throw new NotFoundException('找不到这组练习');
      if (reservation.count) await closeCheckpoint(db, session, dto, parent);
      const { child } = session;
      await this.store.requireActiveLearning(parent.id,child.id,db);
      if (isUnitTest(session.mode)) {
        if (!reservation.count) {
          if (session.result) return session.answerHash===answerHash ? readStoredResult(session.result)
            : {...readStoredResult(session.result),priorSubmission:true};
          throw new ConflictException('测试正在交卷，请稍后重试。');
        }
        return gradeUnitTest(db, session, dto.answers, this.store.resolveDailyNewLimit(child), new Date());
      }
      if (!reservation.count) {
        if(session.result&&(session.mode==='recall'||session.mode==='recall30')&&session.answerHash!==answerHash)
          return {...readStoredResult(session.result),priorSubmission:true};
        if (!session.result || session.answerHash !== answerHash) throw new ConflictException({code:'PRACTICE_SETTLED_DIFFERENT',message:'这组练习已用另一份答案提交'});
        return readStoredResult(session.result);
      }

      const questions = readStudyQuestions(session.questions) as PracticeWord[];
      if (dto.answers.length !== questions.length || dto.answers.length === 0) throw new BadRequestException('请完成本组全部题目');
      const now = new Date();
      const assessmentDays = session.mode === 'recall30' ? 30 : session.mode === 'recall' ? 7 : undefined;
      const receivedDay=shanghaiDate(now);
      // Never trust a device to choose an arbitrary budget day. After a
      // disconnect, only the original server-issue date is eligible.
      const openedDay=shanghaiDate(session.createdAt);
      const deferred=!assessmentDays && openedDay!==receivedDay && typeof dto.finishedAt==='number' &&
        dto.finishedAt>=+session.createdAt && dto.finishedAt<=+now && shanghaiDate(new Date(dto.finishedAt))===openedDay;
      const day=deferred?openedDay:receivedDay;
      const newLimit = this.store.resolveDailyNewLimit(child);
      const reviewLimit = this.store.resolveDailyReviewLimit(child);
      const dayStart = new Date(day + 'T00:00:00+08:00');
      const dailyNew = await db.reviewState.count({ where: { childId: child.id, fromArchive:false,createdAt: { gte: dayStart, lte: endOfShanghaiDay(day) } } });
      const dailyReviews = await db.studyAttempt.count({ where: { childId: child.id, day, review: true, diagnosticOnly: false } });
      // The session reservation owns this transaction. Load the child's
      // history once for the entire packet, never once per exercise.
      const ids = questions.map(word => word.id);
      if (new Set(ids).size !== ids.length) throw new BadRequestException('这组题中有重复的单词，请重新开一组。');
      const scope = { childId: child.id, wordId: { in: ids } };
      const catalog = new Map((await db.word.findMany({
        where: { id: { in: ids } }, select: { id: true, retired: true, spelling:true, meaning:true, unitId:true },
      })).map(word => [word.id, word]));
      const reviews = new Map((await db.reviewState.findMany({ where: scope })).map(row => [row.wordId, row]));
      const units = assessmentDays ? await unitExposures(db, child.id, questions.map(item => item.unitId)) : undefined;
      const presented=assessmentDays ? await db.wordExposure.findMany({
        where:{childId:child.id,cue:{in:ids.map(id=>'card:'+id)}},select:{cue:true,issuedAt:true}
      }) : [];
      const skills = assessmentDays ? [] : await db.wordSkillState.findMany({ where: scope });
      const pace = !assessmentDays && [...reviews.values()].some(r => r.lapses >= 2 && r.box >= 3 && r.nextReviewAt <= endOfShanghaiDay(day))
        ? await recentPace(db,child.id,now) : undefined;
      const byWord = new Map<string, typeof skills>();
      for (const row of skills) {
        const list = byWord.get(row.wordId) ?? [];
        list.push(row);
        byWord.set(row.wordId, list);
      }
      const newBudget = Math.max(0, newLimit - dailyNew);
      const reviewBudget = Math.max(0, reviewLimit - dailyReviews);
      let newSlots = newBudget;
      let reviewSlots = reviewBudget;
      let learnedHits = 0, reviewedHits = 0, correctAnswers = 0, independentCorrect = 0, outsideWindow = 0;
      const repeats = assessmentDays ? [] : await db.studyAttempt.groupBy({
        by:['wordId'], where: { ...scope, day, correct:true, review:true, diagnosticOnly:false, recallAssessment:false,
          answerSupport: { in:['choice','reading','hint'] } }, _count:{ _all:true },
      });
      const rewarded = new Map(repeats.map(row=>[row.wordId,row._count._all]));
      const production = assessmentDays?[]:await db.studyAttempt.groupBy({
        by:['wordId'],where:{...scope,day,correct:true,review:true,diagnosticOnly:false,recallAssessment:false,answerSupport:'independent'},_count:{_all:true},
      });
      const independentlyRewarded=new Map(production.map(row=>[row.wordId,row._count._all]));
      let reviewPoints = 0, reducedRewards = 0, lateSyncPending = 0, changedWords = 0;
      let uncreditedAnswers = 0, choiceCorrect = 0, hintedCorrect = 0, fallbackCorrect = 0;
      const assessmentWrongs: Array<{ wordId: string; meaning: string; spelling: string; exercise: 'write'; userAnswer: string;audioUrl?:string; usageCue?: string; answerCue?: string }> = [];
      const records: AttemptRecord[] = [];
      const states: { wordId: string; box: number }[] = [];
      for (const [index, word] of questions.entries()) {
        const answer = dto.answers[index];
        if (answer.wordId !== word.id || !answer.answer?.trim()) throw new BadRequestException('提交的题目与本组练习不符');
        const existing = reviews.get(word.id) ?? null;
        const target=word.exercise==='context' ? contextTarget(word) : word.spelling;
        const correct = word.exercise !== 'read' && word.exercise !== 'listen'
          ? judgeZhToEn(answer.answer, target, [], word.meaning, word.exercise === 'write', word.exercise !== 'tiles',
            word.exercise === 'context' ? word.contextPrompt : undefined)
          : answer.answer.trim() === word.meaning.trim();
        if (answer.readingFallback && !['listen', 'dictation', 'tiles'].includes(word.exercise)) throw new BadRequestException('本题无需切换为看词');
        const readingFallback = answer.readingFallback ?? false;
        const assisted = !!answer.assisted || readingFallback || word.exercise === 'spell' || word.exercise === 'tiles' || !!word.showSpellingHint;
        const exercise = word.exercise;
        const skill = skillFor(exercise, readingFallback);
        const errorKind = correct ? null : identifyError(skill, answer.answer.trim(), target);
        const answerSupport: AttemptRecord['answerSupport'] = readingFallback ? 'reading'
          : answer.assisted ? 'hint' : independentRecall(exercise, assisted) ? 'independent' : 'choice';
        // An alternate sentence counts for transfer only on its first issue
        // to this child. A previous abandoned card is still an exposure.
        const freshContext = exercise==='context' && !assisted && word.freshContext===true && !!word.contextPrompt;
        const firstAnswer = { deferredDay:deferred ? receivedDay : undefined, exercise, skill, assisted, answerSupport, readingFallback, errorKind, freshContext, spellingSnapshot:word.spelling, meaningSnapshot:word.meaning };
        if (correct) correctAnswers++;
        else if (assessmentDays) assessmentWrongs.push({
          ...gradedUsage(word, answer.answer),audioUrl:word.audioUrl,
          wordId: word.id, spelling: word.spelling, meaning: word.meaning, exercise: 'write', userAnswer: answer.answer.trim(),
        });
        const catalogWord = catalog.get(word.id);
        if (!catalogWord || catalogWord.spelling !== word.spelling ||
            catalogWord.meaning !== word.meaning || catalogWord.unitId !== word.unitId) {
          // Grade the immutable paper but do not teach or reward a replacement word.
          changedWords++;
          uncreditedAnswers++;
          continue;
        }
        const stale = !!existing?.lastStudiedAt && existing.lastStudiedAt > session.createdAt;
        const outsideQuota = existing ? reviewSlots === 0 : newSlots === 0;
        const assessedAt = assessmentDays === 7 ? existing?.recallAssessedAt : existing?.recall30AssessedAt;
        const alreadyAssessed = assessmentDays !== undefined && !!assessedAt;
        if (catalogWord.retired || alreadyAssessed || (assessmentDays === undefined && (stale || outsideQuota))) {
          uncreditedAnswers++;
          records.push({
            id: randomUUID(), childId: child.id, wordId: word.id, correct, rating: correct ? 3 : 1,
            day, review: !!existing && assessmentDays === undefined, recallAssessment: !!assessmentDays,
            diagnosticOnly: true, createdAt: now.toISOString(), ...firstAnswer,
          });
          continue;
        }
        if (assessmentDays !== undefined) {
          if (!existing) throw new ConflictException('找不到该小测的原学习记录');
          const field = assessmentDays === 7 ? 'recallAssessedAt' : 'recall30AssessedAt';
          const window = openAssessmentWindow(existing.createdAt, assessmentDays);
          if (now.getTime() < window.open) throw new ConflictException('还未到这组小测的开放时间');
          const completion = await db.reviewState.updateMany({
            where: { childId: child.id, wordId: word.id, [field]: null },
            data: { [field]: now },
          });
          if (!completion.count) {
            throw new ConflictException('这些单词已在另一部设备完成小测，请重新开始');
          }
          const previousAssessment = assessmentDays === 30 ? existing.recallAssessedAt : existing.recall30AssessedAt;
          const preserved = await db.studyAttempt.findFirst({
            where: { childId: child.id, wordId: word.id, diagnosticOnly: true },
            orderBy: { createdAt: 'desc' }, select: { createdAt: true },
          });
          const exposureGap = existing.exposureUnknown ? undefined : exposureGapSeconds(now, existing.lastStudiedAt ?? existing.createdAt,
            previousAssessment, preserved?.createdAt, presented.find(r=>r.cue==='card:'+word.id)?.issuedAt, recentUnitTest(units?.get(word.id), now));
          const late = now.getTime() >= window.close;
          const unconfirmed = late && typeof dto.finishedAt === 'number' && dto.finishedAt >= +session.createdAt &&
            dto.finishedAt >= window.open && dto.finishedAt < window.close;
          if (late) outsideWindow++;
          if (unconfirmed) lateSyncPending++;
          if (correct) reviewedHits++;
          if (correct && !assisted && !late) independentCorrect++;
          records.push({
            id: randomUUID(), childId: child.id, wordId: word.id, correct, rating: correct ? 3 : 1,
            day, review: false, recallAssessment: true, delayedRecall: true, createdAt: now.toISOString(),
            assessmentDays, assessmentCohortDay: shanghaiDate(new Date(window.open)),
            outsideWindow: late, lateSyncPending: unconfirmed,
            recentExposure: exposureGap !== undefined && exposureGap < DAY_MS / 1000,
            exposureGapSeconds: exposureGap, ...firstAnswer,
          });
          continue;
        }
        if (existing) reviewSlots--; else newSlots--;
        const rating: Rating = correct ? (assisted ? Math.min(answer.rating ?? 2, 2) as Rating : (answer.rating ?? 3)) : 1;
        // If an editor removed the sentence, a former cloze miss can no
        // longer be exercised and must not pin this word to tomorrow forever.
        const history = (byWord.get(word.id) ?? []).filter(row => row.skill !== 'context' || exercise === 'context' ||
          (child.grade >= 3 && !!makeContextPrompt(word.spelling, word.example)));
        const key = { childId: child.id, wordId: word.id, skill };
        const skillWhere = { childId_wordId_skill: key };
        const previous = history.find(row => row.skill === skill) ?? null;
        const skillProgress = {
          ...updateSkill(previous, correct, assisted, now),
          lastError: errorKind ?? (assisted && previous?.lastError && !['guided','audio-text'].includes(previous.lastError) ? previous.lastError : readingFallback && exercise === 'listen' ? 'audio-text' : assisted ? 'guided' : null),
        };
        const guidedFormat = !readingFallback && !answer.assisted && (exercise === 'spell' || exercise === 'tiles');
        const state = await this.store.applyReviewRating(child.id, word.id, rating, db, correct, now, {
          previous: existing,introducedAt:deferred?endOfShanghaiDay(day):undefined,
          proof: {
            ...reviewEvidence(history, skill, skillProgress, guidedFormat),
            shortenHardWords: pace?.shortenHardWords,
            readInstead: correct && readingFallback && exercise === 'listen' && !answer.assisted,
          },
          exercise: readingFallback ? (exercise === 'listen' ? 'read' : 'write') : exercise,
        });
        await db.wordSkillState.upsert({
          where: skillWhere,
          create: { ...key, ...skillProgress, attempts: 1 },
          update: { ...skillProgress, attempts: { increment: 1 } },
        });
        states.push({ wordId: word.id, box: state.box });
        if (correct) {
          if (existing) {
            reviewedHits++;
            // Independent recall and supported/recognition answers have
            // separate 5/2/0 counters for the same word on one Shanghai day.
            const repeatsToday = (answerSupport==='independent'?independentlyRewarded:rewarded).get(word.id)??0;
            reviewPoints += repeatsToday === 0 ? 5 : repeatsToday === 1 ? 2 : 0;
            if (repeatsToday > 0) reducedRewards++;
          } else learnedHits++;
          if (answerSupport === 'reading') fallbackCorrect++;
          else if (answerSupport === 'hint') hintedCorrect++;
          else if (answerSupport === 'independent') independentCorrect++;
          else choiceCorrect++;
        }
        const delayedRecall = word.exercise === 'write' && !!existing?.lastStudiedAt && now.getTime() - existing.lastStudiedAt.getTime() >= 7 * DAY_MS;
        records.push({
          id: randomUUID(), childId: child.id, wordId: word.id, correct, rating, day, review: !!existing,
          delayedRecall, exposureGapSeconds: exposureGapSeconds(now, existing?.lastStudiedAt), ...firstAnswer,
          createdAt: now.toISOString(),
        });
      }
      await this.store.addAttempts(records, db);
      const eventId = 'study:' + child.id + ':' + session.id;
      const payout = await this.wallet.credit({
        childId: child.id, eventId, amount: assessmentDays ? 0 : learnedHits * 10 + reviewPoints,
        reason: '学习结算 · 新学 ' + learnedHits + ' / 复习 ' + reviewedHits,
      }, db);
      // Cap client observations by both the actual age of the issued session
      // and the amount of work. Do not count days spent waiting offline.
      const elapsed = Math.max(0, Math.floor((now.getTime() - session.createdAt.getTime()) / 1000));
      const activeSeconds = typeof dto.activeSeconds === 'number' && Number.isSafeInteger(dto.activeSeconds) && dto.activeSeconds > 0
        ? Math.min(dto.activeSeconds, elapsed, questions.length * 180, 14400) : 0;
      const extraUnit = session.mode.startsWith(EXTRA_PREFIX) ? session.mode.slice(EXTRA_PREFIX.length) : '';
      const coverage = extraUnit ? (await unitCoverage(db,child.id,extraUnit,undefined,questions)).coverage : undefined;
      const correct = correctAnswers;
      const total = questions.length;
      const result = {
        activeSeconds, correct, total, accuracy: Math.round((correct / total) * 100), mode: assessmentDays || extraUnit ? 'review' : session.mode,
        ...(coverage ? {coverage} : {}),
        day, ...(deferred?{submittedDay:receivedDay}:{}),
        nextReview: assessmentDays ? undefined : await this.nextScheduledReview(db, child.id, receivedDay),
        studiedToday: await db.studyAttempt.count({ where: { childId: child.id, day, recallAssessment: false, diagnosticOnly: false } }),
        dailyLimit: newLimit, boxes: states, earnedPoints: payout.delta, balance: payout.balance,
        eventId, assessment: !!assessmentDays, assessmentDays, independentCorrect, outsideWindow, uncreditedAnswers,
        ...(lateSyncPending ? {lateSyncPending}:{}), ...(reducedRewards ? {reducedRewards}:{}),
        ...(changedWords ? {changedWords}:{}),
        ...(assessmentDays ? { assessmentWrongs } : { choiceCorrect, hintedCorrect, fallbackCorrect }),
        learned: learnedHits, reviewed: reviewedHits,
        // Reward amounts only count hits. Learning progress includes attempts.
        introduced: newBudget - newSlots,
        practicedReviews: reviewBudget - reviewSlots,
        retryWords: total - correct,
      };
      await db.practiceSession.update({ where: { id: session.id }, data: { result: JSON.stringify(result) } });
      return result;
    });
  }

  async contextEvidence(parent: ParentUser, dto: ContextEvidenceDto) {
    const child = await this.currentChild(parent);
    if (!child || child.id !== dto.childId) throw new NotFoundException('找不到对应的小屋学习档案');
    const names = ROOM_LESSON_STEPS[dto.activity];
    const now = Date.now();
    if (dto.startedAt < now - 90 * DAY_MS || dto.completedAt > now + 5 * 60_000 ||
        dto.completedAt < dto.startedAt || dto.steps.length !== names.length ||
        !dto.steps.every((step, index) => step?.stepId === names[index])) {
      throw new BadRequestException('小屋任务记录不完整或时间无效');
    }
    const key = { childId: child.id, attemptId: dto.attemptId };
    const evidenceHash = createHash('sha256').update(JSON.stringify([
      dto.activity, dto.version, dto.startedAt, dto.completedAt,
      dto.steps.map(step => [step.stepId, step.firstCorrect, step.assisted]),
    ])).digest('hex');
    const evidence = {
      ...key, activity: dto.activity, version: dto.version, stepCount: names.length, evidenceHash,
      independentCorrect: dto.steps.filter(step => step.firstCorrect && !step.assisted).length,
      assisted: dto.steps.filter(step => step.assisted).length,
      firstErrorSteps: JSON.stringify(dto.steps.filter(step => !step.firstCorrect).map(step => step.stepId)),
      startedAt: new Date(dto.startedAt), completedAt: new Date(dto.completedAt),
    };
    const saved = await this.prisma.roomContextEvidence.upsert({
      where: { childId_attemptId: key }, create: evidence, update: {},
    });
    if ((saved.evidenceHash !== null && saved.evidenceHash !== evidenceHash) ||
        saved.activity !== evidence.activity || saved.version !== evidence.version ||
        saved.independentCorrect !== evidence.independentCorrect || saved.assisted !== evidence.assisted ||
        saved.firstErrorSteps !== evidence.firstErrorSteps ||
        +saved.startedAt !== +evidence.startedAt || +saved.completedAt !== +evidence.completedAt) {
      throw new ConflictException('此小屋任务已经保存了另一份记录');
    }
    return { ok: true };
  }

  async wrongWords(parent: ParentUser) {
    const child = await this.currentChild(parent);
    if (!child) return { items: [] };
    return { items: await this.queries.wrong(child.id) };
  }

  private async currentChild(parent: ParentUser) {
    if (!parent.currentChildId) return undefined;
    const child = await this.store.findChild(parent.currentChildId);
    if (!child || child.parentId !== parent.id) return undefined;
    return child;
  }
}
