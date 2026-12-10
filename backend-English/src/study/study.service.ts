import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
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
import { endOfShanghaiDay, Rating } from './srs';

type Exercise = 'read' | 'listen' | 'spell' | 'write';
type PracticeWord = PublicStudyWord & { exercise: Exercise };

@Injectable()
export class StudyService {
  constructor(
    private readonly store: DataStore,
    private readonly wallet: WalletService,
    private readonly prisma: PrismaService,
  ) {}

  async today(parent: ParentUser) {
    const child = await this.currentChild(parent);
    const member = await this.store.isActiveMember(parent.id);
    const textbooks = await this.store.listTextbooks();
    const studiedToday = child ? await this.store.countToday(child.id) : 0;

    if (!child) {
      const fallback = textbooks[0];
      return {
        needChild: true,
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
    const introducedToday = await this.store.countNewIntroducedToday(child.id);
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

    const usedToday = await this.prisma.studyAttempt.count({ where: { childId: child.id, day: shanghaiDate(), review: true } });
    const dueStates = await this.store.listDueReviews(child.id, shanghaiDate(), Math.max(0, reviewLimit - usedToday));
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
    const remaining = newRemaining + reviewWords.length;

    return {
      needChild: false,
      child: toPublicChild(child),
      textbook: book ? { id: book.id, name: book.name } : null,
      unit: unit ? { id: unit.id, title: unit.title, locked: false } : null,
      words,
      studiedToday,
      dailyLimit: newLimit,
      remaining,
      newLimit,
      newRemaining,
      reviewLimit,
      reviewDue: reviewWords.length,
      reviewRemaining: Math.max(0, reviewLimit - reviewWords.length),
      streak: await this.store.streak(child.id),
      member,
    };
  }

  async review(parent: ParentUser) {
    const child = await this.currentChild(parent);
    if (!child) {
      return {
        needChild: true,
        child: null,
        words: [] as PublicStudyWord[],
        totalWrong: 0,
      };
    }

    const due = await this.store.listDueReviews(child.id, shanghaiDate(), 40);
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
    const child = await this.currentChild(parent);
    if (!child) throw new BadRequestException('请先创建孩子档案');
    const mode = dto.mode ?? 'normal';
    const today = await this.today(parent);
    const usedReviews = await this.prisma.studyAttempt.count({ where: { childId: child.id, day: shanghaiDate(), review: true } });
    const availableReviews = Math.max(0, today.reviewLimit - usedReviews);
    let offeredReviews = 0;
    let words = today.words.filter((word) => word.queueKind !== 'review' || offeredReviews++ < availableReviews);
    let title = today.unit?.title ?? '今日练习';
    if (mode === 'review') {
      const review = await this.review(parent);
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
      words = [];
      for (const word of await this.store.listWords(unit.id)) {
        const isReview = known.has(word.id);
        if (isReview ? remainingReview <= 0 : remainingNew <= 0) continue;
        if (isReview) remainingReview--; else remainingNew--;
        words.push({ ...toPublicWord(word), queueKind: isReview ? 'review' : 'new', box: 0, nextReviewAt: null });
      }
      title = unit.title;
    } else if (dto.focus === 'today' && today.reviewDue) {
      words = words.filter((word) => word.queueKind === 'review').slice(0, 3);
      title = '先复习三个词';
    }

    const questions: PracticeWord[] = words.slice(0, 40).map((word, index) => ({
      ...word, exercise: this.exerciseFor(child.grade, word, index),
    }));
    if (!questions.length) return { sessionId: '', childId: child.id, grade: child.grade, title, words: questions };
    const session = await this.prisma.practiceSession.create({
      data: { id: randomUUID(), childId: child.id, mode, questions: JSON.stringify(questions) },
    });
    return { sessionId: session.id, childId: child.id, grade: child.grade, title, words: questions };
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
    const child = await this.currentChild(parent);
    if (!child) throw new BadRequestException('请先创建孩子档案');
    const canonical = dto.answers.map((answer) => [answer.wordId, answer.answer?.trim(), answer.rating ?? null]);
    const answerHash = createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
    return this.prisma.$transaction(async (db) => {
      const reservation = await db.practiceSession.updateMany({
        where: { id: dto.sessionId, childId: child.id, answerHash: null },
        data: { answerHash },
      });
      const owner = await db.parent.findUnique({ where: { id: parent.id } });
      if (owner?.currentChildId !== child.id) throw new ConflictException('孩子已切换，请返回原档案继续');
      const session = await db.practiceSession.findFirst({ where: { id: dto.sessionId, childId: child.id } });
      if (!session) throw new NotFoundException('找不到这组练习，请切回原来的孩子');
      if (!reservation.count) {
        if (!session.result || session.answerHash !== answerHash) throw new ConflictException('这组练习已用另一份答案提交');
        return JSON.parse(session.result);
      }

      const questions = JSON.parse(session.questions) as PracticeWord[];
      if (dto.answers.length !== questions.length || dto.answers.length === 0) throw new BadRequestException('请完成本组全部题目');
      const now = new Date();
      const day = shanghaiDate(now);
      const membership = await db.membership.findUnique({ where: { parentId: parent.id } });
      const member = !!membership && membership.endAt > now;
      const newLimit = this.store.resolveDailyNewLimit(child, member);
      const reviewLimit = this.store.resolveDailyReviewLimit(child, member);
      const dayStart = new Date(day + 'T00:00:00+08:00');
      const dailyNew = await db.reviewState.count({ where: { childId: child.id, createdAt: { gte: dayStart, lte: endOfShanghaiDay(day) } } });
      const dailyReviews = await db.studyAttempt.count({ where: { childId: child.id, day, review: true } });
      let newSlots = Math.max(0, newLimit - dailyNew);
      let reviewSlots = Math.max(0, reviewLimit - dailyReviews);
      let learnedHits = 0, reviewedHits = 0;
      const records: AttemptRecord[] = [];
      const states: { wordId: string; box: number }[] = [];
      for (const [index, word] of questions.entries()) {
        const answer = dto.answers[index];
        if (answer.wordId !== word.id || !answer.answer?.trim()) throw new BadRequestException('提交的题目与本组练习不符');
        const existing = await db.reviewState.findUnique({ where: { childId_wordId: { childId: child.id, wordId: word.id } } });
        const correct = word.exercise === 'write' || word.exercise === 'spell'
          ? judgeZhToEn(answer.answer, word.spelling)
          : answer.answer.trim() === word.meaning.trim();
        if (existing) reviewSlots--; else newSlots--;
        if (newSlots < 0 || (existing && reviewSlots < 0)) throw new ConflictException('今天的练习已在另一处更新，当前档案保留了这组答案');
        const rating: Rating = correct ? (answer.rating ?? 3) : 1;
        const state = await this.store.applyReviewRating(child.id, word.id, rating, db);
        states.push({ wordId: word.id, box: state.box });
        if (correct) { if (existing) reviewedHits++; else learnedHits++; }
        const delayedRecall = word.exercise === 'write' && !!existing?.lastStudiedAt && now.getTime() - existing.lastStudiedAt.getTime() >= 7 * 86_400_000;
        records.push({ id: randomUUID(), childId: child.id, wordId: word.id, correct, rating, day, review: !!existing, delayedRecall, createdAt: now.toISOString() });
      }
      await this.store.addAttempts(records, db);
      const eventId = 'study:' + child.id + ':' + session.id;
      const payout = await this.wallet.credit({
        childId: child.id, eventId, amount: learnedHits * 10 + reviewedHits * 5,
        reason: '学习结算 · 新学 ' + learnedHits + ' / 复习 ' + reviewedHits,
      }, db);
      const correct = learnedHits + reviewedHits;
      const total = records.length;
      const result = {
        correct, total, accuracy: Math.round((correct / total) * 100), mode: session.mode,
        studiedToday: await db.studyAttempt.count({ where: { childId: child.id, day } }),
        dailyLimit: newLimit, member, boxes: states, earnedPoints: payout.delta, balance: payout.balance,
        eventId, learned: learnedHits, reviewed: reviewedHits, retryWords: states.filter((state) => state.box <= 2).length,
      };
      await db.practiceSession.update({ where: { id: session.id }, data: { result: JSON.stringify(result) } });
      return result;
    });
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
