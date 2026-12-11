import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { shanghaiDate } from '../common/day';
import { PrismaService } from '../prisma/prisma.service';
import { StartPracticeDto } from './dto/start-practice.dto';
import { judgeZhToEn } from './answer-judge';
import { toPublicWord } from '../common/word';
import {
  AttemptRecord,
  ParentUser,
  PublicStudyWord,
  toPublicChild,
} from '../domain/types';
import { WalletService } from '../economy/wallet.service';
import { DataStore } from '../store/data.store';
import { SubmitSessionDto } from './dto/submit-session.dto';
import { ContextEvidenceDto, ROOM_LESSON_STEPS } from './dto/context-evidence.dto';
import { endOfShanghaiDay, Rating } from './srs';

import {
  ASSESSMENT_DAYS, AssessmentDays, DAY_MS, Exercise, LearningSkill,
  chooseWeakSkill, dueAssessmentCohort, exposureGapSeconds, identifyError,
  makeContextPrompt, openAssessmentWindow, skillFor, updateSkill,
} from './learning-evidence';

type PracticeWord = PublicStudyWord & {
  exercise: Exercise;
  skill?: LearningSkill;
  contextPrompt?: string;
  showSpellingHint?: boolean;
  timeWindowClosesAt?: string;
};

@Injectable()
export class StudyService {
  constructor(
    private readonly store: DataStore,
    private readonly wallet: WalletService,
    private readonly prisma: PrismaService,
  ) {}

  async today(parent: ParentUser, now = new Date()) {
    const day = shanghaiDate(now);
    const child = await this.currentChild(parent);
    const member = await this.store.isActiveMember(parent.id, now);
    const textbooks = await this.store.listTextbooks();
    const studiedToday = child ? await this.store.countToday(child.id, day, false) : 0;
    const [recallReady, recall30Ready] = child
      ? await Promise.all(ASSESSMENT_DAYS.map(async days => (await this.recallWords(child.id, days, now)).length))
      : [0, 0];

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
        dailyLimit: this.store.limits.freeDaily,
        remaining: this.store.limits.freeDaily,
        newLimit: this.store.limits.freeDaily,
        newRemaining: this.store.limits.freeDaily,
        reviewLimit: 20,
        reviewDue: 0,
        reviewRemaining: 20,
        streak: 0,
        member,
      };
    }

    const newLimit = this.store.resolveDailyNewLimit(child, member);
    const reviewLimit = this.store.resolveDailyReviewLimit(child, member);
    const introducedToday = await this.store.countNewIntroducedToday(child.id, day);
    const newRemaining = Math.max(0, newLimit - introducedToday);

    const book =
      (child.textbookId
        ? textbooks.find((item) => item.id === child.textbookId)
        : undefined) ??
      textbooks.find(
        (item) => item.grade === child.grade && item.volume === '上册',
      ) ??
      textbooks.find((item) => item.grade === child.grade) ??
      textbooks[0];
    const units = await this.store.listUnits(book?.id);
    const unlocked = units.filter((item) => item.free || member);
    let unit = unlocked[0];

    const usedToday = await this.prisma.studyAttempt.count({ where: { childId: child.id, day, review: true, diagnosticOnly: false } });
    const dueStates = await this.store.listDueReviews(child.id, day, Math.max(0, reviewLimit - usedToday));
    const knownIds = await this.store.listKnownWordIds(child.id);

    const reviewWords: PublicStudyWord[] = [];
    for (const state of dueStates) {
      const word = await this.store.findWord(state.wordId);
      if (!word) continue;
      reviewWords.push({
        ...toPublicWord(word),
        queueKind: 'review',
        box: state.box,
        nextReviewAt: state.nextReviewAt,
      });
    }

    const newWords: PublicStudyWord[] = [];
    if (newRemaining > 0) {
      let pool: Awaited<ReturnType<DataStore["listWords"]>> = [];
      for (const candidate of unlocked) {
        const unseen = (await this.store.listWords(candidate.id)).filter((word) => !knownIds.has(word.id));
        if (unseen.length) { unit = candidate; pool = unseen; break; }
      }
      for (const word of pool) {
        if (newWords.length >= newRemaining) break;
        if (knownIds.has(word.id)) continue;
        newWords.push({
          ...toPublicWord(word),
          queueKind: 'new',
          box: 0,
          nextReviewAt: null,
        });
      }
    }

    // 复习优先，再补新词（芝士单词式）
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
      newLimit,
      newRemaining,
      reviewLimit,
      reviewDue: reviewWords.length,
      reviewRemaining: Math.max(0, reviewLimit - usedToday),
      streak: await this.store.streak(child.id, day),
      member,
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
    if (!child) {
      return {
        needChild: true,
        child: null,
        words: [] as PublicStudyWord[],
        totalWrong: 0,
      };
    }

    const due = await this.store.listDueReviews(child.id, day, 40);
    const items: PublicStudyWord[] = [];
    for (const state of due) {
      const word = await this.store.findWord(state.wordId);
      if (!word) continue;
      items.push({
        ...toPublicWord(word),
        queueKind: 'review',
        box: state.box,
        nextReviewAt: state.nextReviewAt,
      });
    }

    // 若没有到期词，回退弱词本
    if (items.length === 0) {
      const wrongs = await this.buildWrongItems(child.id);
      return {
        needChild: false,
        child: toPublicChild(child),
        words: wrongs.slice(0, 20).map((w) => ({
          ...w,
          queueKind: 'review' as const,
          box: 1,
          nextReviewAt: null,
        })),
        totalWrong: wrongs.length,
      };
    }

    return {
      needChild: false,
      child: toPublicChild(child),
      words: items,
      totalWrong: items.length,
    };
  }

  async start(parent: ParentUser, dto: StartPracticeDto) {
    const now = new Date();
    const child = await this.currentChild(parent);
    if (!child) throw new BadRequestException('请先创建孩子档案');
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
    const mode = dto.mode ?? 'normal';
    const today = await this.today(parent, now);
    const availableReviews = today.reviewRemaining;
    let words = today.words;
    let title = today.unit?.title ?? '今日练习';
    if (mode === 'review' && dto.focus === 'today') {
      words = words.filter(word => word.queueKind === 'review' && (!dto.unitId || word.unitId === dto.unitId) &&
        (!dto.wordIds?.length || dto.wordIds.includes(word.id))).slice(0, 3);
      title = words.length ? `先复习 ${words.length} 个词` : '到期复习';
    } else if (mode === 'review') {
      const review = await this.review(parent, today.day);
      const weak = dto.unitId || dto.wordIds?.length ? (await this.wrongWords(parent)).items : [];
      const candidates = new Map([...review.words, ...weak.map((word) => ({ ...word, queueKind: 'review' as const, nextReviewAt: word.nextReviewAt ?? null }))].map((word) => [word.id, word]));
      words = [...candidates.values()].filter((word) => (!dto.unitId || word.unitId === dto.unitId) &&
        (!dto.wordIds?.length || dto.wordIds.includes(word.id))).slice(0, availableReviews);
      title = '到期复习';
    } else if (dto.unitId) {
      const unit = await this.store.findUnit(dto.unitId);
      if (!unit) throw new NotFoundException('单元不存在');
      if (!unit.free && !today.member) throw new ForbiddenException('该单元暂不可练习');
      const known = await this.store.listKnownWordIds(child.id);
      let remainingReview = availableReviews;
      let remainingNew = today.newRemaining;
      const selectedWordIds = dto.wordIds && new Set(dto.wordIds);
      words = [];
      for (const word of await this.store.listWords(unit.id)) {
        if (selectedWordIds && !selectedWordIds.has(word.id)) continue;
        const isReview = known.has(word.id);
        if (isReview ? remainingReview <= 0 : remainingNew <= 0) continue;
        if (isReview) remainingReview--; else remainingNew--;
        words.push({ ...toPublicWord(word), queueKind: isReview ? 'review' : 'new', box: 0, nextReviewAt: null });
      }
      title = unit.title;
    } else if (dto.focus === 'today' && today.reviewDue) {
      words = words.filter((word) => word.queueKind === 'review').slice(0, 3);
      title = `先复习 ${words.length} 个词`;
    }

    const selected = words.slice(0, 40);
    const outcomes = await this.prisma.wordSkillState.findMany({
      where: { childId: child.id, wordId: { in: selected.map(word => word.id) } },
      select: { wordId: true, skill: true, independentStreak: true, dueAt: true, lastError: true },
    });
    const byWord = new Map<string, typeof outcomes>();
    for (const row of outcomes) {
      const list = byWord.get(row.wordId) ?? [];
      list.push(row);
      byWord.set(row.wordId, list);
    }
    const todayEnd = endOfShanghaiDay(today.day);
    return this.savePractice(child, mode, title, selected.map((word, index) => {
      let exercise = this.exerciseFor(child.grade, word, index);
      const contextPrompt = child.grade >= 3 ? makeContextPrompt(word.spelling, word.example) : undefined;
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
          exercise = needsHint || (!retry && child.grade <= 2) ? 'spell' : 'write';
        }
        if (selectedSkill === 'context') exercise = 'context';
      } else if (contextPrompt && child.grade >= 7 && index % 4 === 3) {
        exercise = 'context';
      }
      return {
        ...word, exercise, skill: skillFor(exercise),
        ...(exercise === 'context' ? { contextPrompt } : {}),
        showSpellingHint: child.grade <= 2 && exercise === 'spell',
      };
    }));
  }

  private recallWords(childId: string, days: AssessmentDays, now: Date) {
    const assessed = days === 7 ? { recallAssessedAt: null } : { recall30AssessedAt: null };
    return this.prisma.reviewState.findMany({
      where: { childId, ...assessed, word: { retired: false }, createdAt: dueAssessmentCohort(now, days) },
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
  ) {
    const snapshot = { childId: child.id, grade: child.grade, title, words: questions, assessmentDays };
    if (!questions.length) return { sessionId: '', ...snapshot };
    const session = await this.prisma.practiceSession.create({
      data: { id: randomUUID(), childId: child.id, mode, questions: JSON.stringify(questions), createdAt: new Date() },
    });
    return { sessionId: session.id, ...snapshot };
  }

  private exerciseFor(grade: number, word: PublicStudyWord, index: number): Exercise {
    if (word.queueKind === 'review') {
      if (grade <= 2 && word.box < 4) return word.box <= 1 ? 'listen' : 'spell';
      if (word.box <= 1) return grade <= 2 ? 'listen' : 'spell';
      return 'write';
    }
    if (grade <= 2) return (['listen', 'read', 'spell'] as const)[index % 3];
    if (grade <= 6) return (['read', 'listen', 'spell', 'write'] as const)[index % 4];
    return (['read', 'write', 'spell', 'write'] as const)[index % 4];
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
      const { child } = session;
      if (!reservation.count) {
        if (!session.result || session.answerHash !== answerHash) throw new ConflictException('这组练习已用另一份答案提交');
        return JSON.parse(session.result);
      }

      const questions = JSON.parse(session.questions) as PracticeWord[];
      if (dto.answers.length !== questions.length || dto.answers.length === 0) throw new BadRequestException('请完成本组全部题目');
      const now = new Date();
      const assessmentDays = session.mode === 'recall30' ? 30 : session.mode === 'recall' ? 7 : undefined;
      const day = shanghaiDate(now);
      const membership = await db.membership.findUnique({ where: { parentId: parent.id } });
      const member = !!membership && membership.endAt > now;
      const newLimit = this.store.resolveDailyNewLimit(child, member);
      const reviewLimit = this.store.resolveDailyReviewLimit(child, member);
      const dayStart = new Date(day + 'T00:00:00+08:00');
      const dailyNew = await db.reviewState.count({ where: { childId: child.id, createdAt: { gte: dayStart, lte: endOfShanghaiDay(day) } } });
      const dailyReviews = await db.studyAttempt.count({ where: { childId: child.id, day, review: true, diagnosticOnly: false } });
      const catalog = new Map((await db.word.findMany({
        where: { id: { in: questions.map(word => word.id) } }, select: { id: true, retired: true },
      })).map(word => [word.id, word]));
      let newSlots = Math.max(0, newLimit - dailyNew);
      let reviewSlots = Math.max(0, reviewLimit - dailyReviews);
      let learnedHits = 0, reviewedHits = 0, correctAnswers = 0, independentCorrect = 0, outsideWindow = 0;
      let uncreditedAnswers = 0;
      const records: AttemptRecord[] = [];
      const states: { wordId: string; box: number }[] = [];
      for (const [index, word] of questions.entries()) {
        const answer = dto.answers[index];
        if (answer.wordId !== word.id || !answer.answer?.trim()) throw new BadRequestException('提交的题目与本组练习不符');
        const existing = await db.reviewState.findUnique({ where: { childId_wordId: { childId: child.id, wordId: word.id } } });
        const correct = word.exercise === 'write' || word.exercise === 'spell' || word.exercise === 'context'
          ? judgeZhToEn(answer.answer, word.spelling)
          : answer.answer.trim() === word.meaning.trim();
        if (answer.readingFallback && word.exercise !== 'listen') throw new BadRequestException('本题无需切换为看词');
        const readingFallback = answer.readingFallback ?? false;
        const assisted = !!answer.assisted || readingFallback || word.exercise === 'spell' || !!word.showSpellingHint;
        const exercise = word.exercise;
        const skill = skillFor(exercise, readingFallback);
        const errorKind = correct ? null : identifyError(skill, answer.answer.trim(), word.spelling);
        const firstAnswer = { exercise, skill, assisted, readingFallback, errorKind };
        if (correct) correctAnswers++;
        const catalogWord = catalog.get(word.id);
        if (!catalogWord) {
          // The original packet remains gradeable after a whole unit is
          // removed, while the obsolete word cannot be a new foreign key.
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
          const exposureGap = exposureGapSeconds(now, existing.lastStudiedAt ?? existing.createdAt, previousAssessment, preserved?.createdAt);
          const late = now.getTime() >= window.close;
          if (late) outsideWindow++;
          if (correct) reviewedHits++;
          if (correct && !assisted && !late) independentCorrect++;
          records.push({
            id: randomUUID(), childId: child.id, wordId: word.id, correct, rating: correct ? 3 : 1,
            day, review: false, recallAssessment: true, delayedRecall: true, createdAt: now.toISOString(),
            assessmentDays, assessmentCohortDay: shanghaiDate(new Date(window.open)),
            outsideWindow: late, recentExposure: exposureGap === undefined || exposureGap < DAY_MS / 1000,
            exposureGapSeconds: exposureGap, ...firstAnswer,
          });
          continue;
        }
        if (existing) reviewSlots--; else newSlots--;
        const rating: Rating = correct ? (assisted ? Math.min(answer.rating ?? 2, 2) as Rating : (answer.rating ?? 3)) : 1;
        const state = await this.store.applyReviewRating(child.id, word.id, rating, db);
        const key = { childId: child.id, wordId: word.id, skill };
        const skillWhere = { childId_wordId_skill: key };
        const previous = await db.wordSkillState.findUnique({ where: skillWhere });
        const skillProgress = {
          ...updateSkill(previous, correct, assisted, now),
          lastError: errorKind ?? (assisted ? 'guided' : null),
        };
        await db.wordSkillState.upsert({
          where: skillWhere,
          create: { ...key, ...skillProgress, attempts: 1 },
          update: { ...skillProgress, attempts: { increment: 1 } },
        });
        const nextSkill = await db.wordSkillState.findFirst({
          where: { childId: child.id, wordId: word.id }, orderBy: { dueAt: 'asc' }, select: { dueAt: true },
        });
        await db.reviewState.update({
          where: { childId_wordId: { childId: child.id, wordId: word.id } },
          data: { nextReviewAt: nextSkill?.dueAt ?? state.nextReviewAt, lastExercise: readingFallback ? 'read' : exercise, lastExerciseCorrect: correct },
        });
        states.push({ wordId: word.id, box: state.box });
        if (correct) {
          if (existing) reviewedHits++; else learnedHits++;
          if (!assisted) independentCorrect++;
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
        childId: child.id, eventId, amount: assessmentDays ? 0 : learnedHits * 10 + reviewedHits * 5,
        reason: '学习结算 · 新学 ' + learnedHits + ' / 复习 ' + reviewedHits,
      }, db);
      const correct = correctAnswers;
      const total = questions.length;
      const result = {
        correct, total, accuracy: Math.round((correct / total) * 100), mode: assessmentDays ? 'review' : session.mode,
        day,
        nextReview: assessmentDays ? undefined : await this.nextScheduledReview(db, child.id, day),
        studiedToday: await db.studyAttempt.count({ where: { childId: child.id, day, recallAssessment: false, diagnosticOnly: false } }),
        dailyLimit: newLimit, member, boxes: states, earnedPoints: payout.delta, balance: payout.balance,
        eventId, assessment: !!assessmentDays, assessmentDays, independentCorrect, outsideWindow, uncreditedAnswers,
        learned: learnedHits, reviewed: reviewedHits,
        retryWords: assessmentDays ? total - correct : states.filter((state) => state.box <= 2).length,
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
    const items = await this.buildWrongItems(child.id);
    const withBox = [];
    for (const item of items) {
      const state = await this.store.getReviewState(child.id, item.id);
      withBox.push({
        ...item,
        box: state?.box ?? 1,
        nextReviewAt: state?.nextReviewAt ?? null,
      });
    }
    return { items: withBox };
  }

  private async buildWrongItems(childId: string) {
    const wrongs = await this.store.listWrong(childId);
    const items: (ReturnType<typeof toPublicWord> & { wrongCount: number })[] = [];
    for (const record of wrongs) {
      const word = await this.store.findWord(record.wordId);
      if (!word) continue;
      const publicWord = toPublicWord(word);
      items.push({
        ...publicWord,
        wrongCount: record.wrongCount,
      });
    }
    return items;
  }

  private async currentChild(parent: ParentUser) {
    if (!parent.currentChildId) return undefined;
    const child = await this.store.findChild(parent.currentChildId);
    if (!child || child.parentId !== parent.id) return undefined;
    return child;
  }
}
