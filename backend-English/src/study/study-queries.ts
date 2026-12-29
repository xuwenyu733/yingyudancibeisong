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
      orderBy: [{nextReviewAt:'asc'},{box:'asc'},{lapses:'desc'},{lastStudiedAt:'asc'},{wordId:'asc'}],
      select: { word: true, box: true, nextReviewAt: true }, take,
    });
    return rows.map(({ word, box, nextReviewAt }) => ({
      ...toPublicWord(word), box, nextReviewAt: nextReviewAt.toISOString(), queueKind: 'review' as const,
    }));
  }

  // Scope the history by child, not just the textbook word. Neither a late
  // duplicate nor a memory check should displace a successful practice.
  async recentFormats(childId: string, ids: string[]) {
    const rows = !ids.length ? [] : await this.db.word.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        attempts: {
          where: { childId, diagnosticOnly: false, recallAssessment: false },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 3,
          select: { exercise: true, skill: true, readingFallback: true, assisted: true, correct: true },
        },
      },
    });
    return new Map(rows.map(row => [row.id, row.attempts]));
  }

  async nextUnit(childId: string, ids: string[], take: number) {
    if (!ids.length) return null;
    const filter = { retired: false, reviewStates: { none: { childId } } };
    const where = { id: { in: ids }, words: { some: filter } };
    const orderBy = [{ order: 'asc' as const }, { id: 'asc' as const }];
    // The route still needs its place when today's batch is finished.
    // Do not include any more questions just to identify the next unit.
    if (take <= 0) {
      const next = await this.db.unit.findFirst({ where, orderBy, select: { id: true } });
      return next ? { id: next.id, words: [] } : null;
    }
    const unit = await this.db.unit.findFirst({
      where, orderBy,
      select: { id: true, words: { where: filter, orderBy: [{sortOrder:'asc'}, { id: 'asc' }], take } },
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
        childId, nextReviewAt: { gt: endOfShanghaiDay(day) },
        word: { retired: false, ...(unitId ? { unitId } : {}) },
      },
      orderBy: [{ nextReviewAt: 'asc' }, { wordId: 'asc' }],
      select: { word: true, box: true, nextReviewAt: true },
    });
    return rows.map(({ word, box, nextReviewAt }) => ({
      ...toPublicWord(word), box, nextReviewAt: nextReviewAt.toISOString(), queueKind: 'review' as const,
    }));
  }

  // Unlike the due queue, this includes mastered words and has no daily cut-off.
  async learned(childId: string, unitId: string) {
    const rows = await this.db.reviewState.findMany({
      where: { childId, word: { unitId, retired: false } },
      orderBy: [{word:{sortOrder:'asc'}},{wordId:'asc'}],
      select: { word: true, box: true, nextReviewAt: true },
    });
    return rows.map(({ word, box, nextReviewAt }) => ({
      ...toPublicWord(word), box, nextReviewAt: nextReviewAt.toISOString(), queueKind: 'review' as const,
    }));
  }


  // A child's own retest may include a word outside the first 40 due reviews.
  // Its quota is still enforced at settlement. Do not drop a missed word
  // just because its scheduled review has not come up in today's queue yet.
  async retest(childId: string, ids: string[], unitId?: string) {
    const rows = await this.db.reviewState.findMany({
      where: { childId, wordId: { in: ids }, word: { retired: false, ...(unitId ? { unitId } : {}) } },
      select: { word: true, box: true, nextReviewAt: true },
    });
    const byId = new Map(rows.map(row => [row.word.id, row]));
    return [...new Set(ids)].flatMap(id => {
      const row = byId.get(id);
      return row ? [{ ...toPublicWord(row.word), box: row.box,
        nextReviewAt: row.nextReviewAt.toISOString(), queueKind: 'review' as const }] : [];
    });
  }

  async wrong(childId: string) {
    const rows = await this.db.wrongWord.findMany({
      where: { childId, word: { retired: false } },
      orderBy: { wordId: 'asc' },
      select: { wrongCount: true, word: { include: {
        reviewStates: { where: { childId }, select: { box: true, nextReviewAt: true, lastExerciseCorrect: true, lapses: true, fromArchive: true } },
        _count: { select: { attempts: { where: { childId, diagnosticOnly: false, recallAssessment: false, correct: false } } } },
      } } },
    });
    return rows.flatMap(({ wrongCount, word }) => {
      const state = word.reviewStates[0];
      const misses = word._count.attempts;
      // Older clients recorded a synthetic first miss at box 1 or 2. Correct
      // it on read only for ordinary records. A migrated notebook keeps its
      // outstanding misses without creating attempts in this family's reports.
      if (!state?.fromArchive && !misses && state?.lastExerciseCorrect === true && !state.lapses) return [];
      return [{ ...toPublicWord(word), wrongCount: !state?.fromArchive && misses ? Math.min(wrongCount, misses) : wrongCount,
        box: state?.box ?? 1, nextReviewAt: state?.nextReviewAt.toISOString() ?? null }];
    }).sort((a,b) => b.wrongCount - a.wrongCount);
  }
}
