import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { unitTestSummary } from '../study/unit-test';
import { ParentUser, Unit } from '../domain/types';
import { toPublicWord } from '../common/word';
import { isLegacyDemo } from '../data/pep-catalog';
import { DataStore } from '../store/data.store';

@Injectable()
export class TextbooksService {
  constructor(private readonly store: DataStore, private readonly prisma: PrismaService) {}

  async list(parent: ParentUser) {
    const id = parent.currentChildId;
    // Count on the server. Loading a menu should not materialize every spelling,
    // pronunciation, example and review record in the entire school syllabus.
    const countsFor = (childId?: string) => this.prisma.word.groupBy({
      by: ['unitId'],
      where: { retired: false, ...(childId ? { reviewStates: { some: { childId } } } : {}) },
      _count: { _all: true },
    });
    const [textbooks, units, counts, known, tests] = await Promise.all([
      this.store.listTextbooks(), this.store.listUnits(), countsFor(),
      id ? countsFor(id) : [],
      id ? unitTestSummary(this.prisma, id) : new Map<string, never>(),
    ]);
    const totals = new Map(counts.map(row => [row.unitId, row._count._all]));
    const learned = new Map(known.map(row => [row.unitId, row._count._all]));
    const items = textbooks.map(book => ({
      ...book,
      units: units.filter(unit => unit.textbookId === book.id).map(unit => ({
        ...this.toUnitView(unit), wordCount: totals.get(unit.id) ?? 0,
        learnedCount: learned.get(unit.id) ?? 0, unitTest: tests.get(unit.id),
      })),
    })).filter(book => !isLegacyDemo(book.id) || book.units.some(unit => unit.learnedCount || unit.unitTest));
    return { items };
  }

  async wordsOfUnit(parent: ParentUser, unitId: string) {
    const unit = await this.store.findUnit(unitId);
    if (!unit) throw new NotFoundException('单元不存在');

    const words = await this.store.listWords(unit.id);
    return {
      unit: { ...this.toUnitView(unit), wordCount: words.length },
      words: words.map((word) => toPublicWord(word)),
    };
  }

  private toUnitView(unit: Unit) {
    return {
      id: unit.id,
      title: unit.title,
      order: unit.order,
      free: true,
      locked: false,
      wordCount: 0,
      learnedCount: 0,
    };
  }
}
