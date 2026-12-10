import { Injectable } from '@nestjs/common';
import { addDays, shanghaiDate } from '../common/day';
import { ParentUser, toPublicChild } from '../domain/types';
import { DataStore } from '../store/data.store';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ReportsService {
  constructor(private readonly store: DataStore, private readonly prisma: PrismaService) {}

  async weekly(parent: ParentUser) {
    const child = parent.currentChildId
      ? await this.store.findChild(parent.currentChildId)
      : undefined;
    const today = shanghaiDate();
    const days = Array.from({ length: 7 }, (_, index) =>
      addDays(today, index - 6),
    );

    const period = { start: days[0], end: today };
    if (!child || child.parentId !== parent.id) {
      return {
        child: null,
        period,
        delayedRecall: { total: 0, correct: 0, accuracy: null },
        practiceSuggestion: "创建学习档案后，可在这里查看陪练建议。",
        studiedCount: 0,
        accuracy: 0,
        activeDays: 0,
        streak: 0,
        wrongTop: [],
        daily: days.map((date) => ({ date, count: 0 })),
      };
    }

    const inRange = await this.prisma.studyAttempt.findMany({
      where: { childId: child.id, day: { gte: period.start, lte: period.end } },
      select: { day: true, correct: true, delayedRecall: true },
    });
    const recalls = inRange.filter((item) => item.delayedRecall);
    const recalled = recalls.filter((item) => item.correct).length;
    const correct = inRange.filter((item) => item.correct).length;
    const activeDays = new Set(inRange.map((item) => item.day)).size;
    const counts = new Map<string, number>();
    for (const item of inRange) {
      counts.set(item.day, (counts.get(item.day) ?? 0) + 1);
    }

    const wrongTop: {
      spelling: string;
      meaning: string;
      wrongCount: number;
    }[] = [];
    for (const record of (await this.store.listWrong(child.id)).slice(0, 5)) {
      const word = await this.store.findWord(record.wordId);
      if (!word) continue;
      wrongTop.push({
        spelling: word.spelling,
        meaning: word.meaning,
        wrongCount: record.wrongCount,
      });
    }

    return {
      child: toPublicChild(child),
      period,
      delayedRecall: { total: recalls.length, correct: recalled, accuracy: recalls.length ? Math.round(recalled / recalls.length * 100) : null },
      practiceSuggestion: wrongTop.length
        ? '今晚陪练两分钟：' + wrongTop.slice(0, 3).map((word) => word.spelling).join('、') + '。先读中文，让孩子自己说英文。'
        : inRange.length ? '请孩子挑两个学过的词，用其中一个讲一句英文。' : '和孩子一起完成今天的第一组练习。',
      studiedCount: inRange.length,
      accuracy:
        inRange.length === 0 ? 0 : Math.round((correct / inRange.length) * 100),
      activeDays,
      streak: await this.store.streak(child.id),
      wrongTop,
      daily: days.map((date) => ({ date, count: counts.get(date) ?? 0 })),
    };
  }
}
