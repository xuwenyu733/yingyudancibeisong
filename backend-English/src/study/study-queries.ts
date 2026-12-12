import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { toPublicWord } from '../common/word';
import { endOfShanghaiDay } from './srs';

// Keep ranking in SQL. Avoid one query per word or exhausted unit.
@Injectable()
export class StudyQueries {
  constructor(private readonly db: PrismaService) {}

  async due(childId: string, day: string, take: number) {
    if (take <= 0) return [];
    const rows = await this.db.reviewState.findMany({
      where: { childId, nextReviewAt: { lte: endOfShanghaiDay(day) }, word: { retired: false } },
      orderBy: [{ box: 'asc' }, { nextReviewAt: 'asc' }, { wordId: 'asc' }],
      select: { word: true, box: true, nextReviewAt: true }, take,
    });
    return rows.map(({ word, box, nextReviewAt }) => ({
      ...toPublicWord(word), box, nextReviewAt: nextReviewAt.toISOString(), queueKind: 'review' as const,
    }));
  }

  async nextUnit(childId: string, ids: string[], take: number) {
    if (!ids.length || take <= 0) return null;
    const filter = { retired: false, reviewStates: { none: { childId } } };
    const unit = await this.db.unit.findFirst({
      where: { id: { in: ids }, words: { some: filter } },
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
      select: { id: true, words: { where: filter, orderBy: { id: 'asc' }, take } },
    });
    if (!unit) return null;
    return { id: unit.id, words: unit.words.map(word => ({
      ...toPublicWord(word), box: 0, nextReviewAt: null, queueKind: 'new' as const,
    })) };
  }

  // Newly learned words remain available for voluntary practice by unit.
  // They do not become overdue or mistaken merely because their box is low.
  async optional(childId: string, day: string, unitId?: string) {
    const rows = await this.db.reviewState.findMany({
      where: {
        childId, box: { lte: 2 }, nextReviewAt: { gt: endOfShanghaiDay(day) },
        word: { retired: false, ...(unitId ? { unitId } : {}) },
      },
      orderBy: [{ nextReviewAt: 'asc' }, { wordId: 'asc' }],
      select: { word: true, box: true, nextReviewAt: true },
    });
    return rows.map(({ word, box, nextReviewAt }) => ({
      ...toPublicWord(word), box, nextReviewAt: nextReviewAt.toISOString(), queueKind: 'review' as const,
    }));
  }

  async wrong(childId: string) {
    const rows = await this.db.wrongWord.findMany({
      where: { childId, word: { retired: false } },
      orderBy: { wordId: 'asc' },
      select: { wrongCount: true, word: { include: {
        reviewStates: { where: { childId }, select: { box: true, nextReviewAt: true, lastExerciseCorrect: true, lapses: true } },
        _count: { select: { attempts: { where: { childId, diagnosticOnly: false, recallAssessment: false, correct: false } } } },
      } } },
    });
    return rows.flatMap(({ wrongCount, word }) => {
      const state = word.reviewStates[0];
      const misses = word._count.attempts;
      // Older clients recorded a synthetic first miss at box 1 or 2. Correct
      // it on read. Retain imported entries without corroborating history.
      if (!misses && state?.lastExerciseCorrect === true && !state.lapses) return [];
      return [{ ...toPublicWord(word), wrongCount: misses ? Math.min(wrongCount, misses) : wrongCount,
        box: state?.box ?? 1, nextReviewAt: state?.nextReviewAt.toISOString() ?? null }];
    }).sort((a,b) => b.wrongCount - a.wrongCount);
  }
}
