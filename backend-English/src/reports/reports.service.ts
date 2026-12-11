import { Injectable } from '@nestjs/common';
import { addDays, shanghaiDate } from '../common/day';
import { ParentUser, toPublicChild } from '../domain/types';
import { DataStore } from '../store/data.store';
import { PrismaService } from '../prisma/prisma.service';
import { ASSESSMENT_DAYS, DAY_MS, LEARNING_SKILLS } from '../study/learning-evidence';

const emptyWindow = (days: (typeof ASSESSMENT_DAYS)[number]) => ({
  days, assigned: 0, tested: 0, independentCorrect: 0, recentExposure: 0,
  cleanSample: 0, cleanCorrect: 0, late: 0,
});

const support: Record<string, string> = {
  meaning: '先让孩子用自己的话解释，再举一个相关的物品或动作。',
  listening: '先播放一次发音，让孩子闭眼听，再说说听到了什么。',
  spelling: '读出单词、拍出每个音节，请孩子合上答案试拼一次。',
  'letter-order': '请孩子把字母按读音拆成两小组，合上答案再写。',
  'word-form': '用两个短句分别练原形和变化形式，最后让孩子自己选一次。',
  context: '把例句换一个人或地方，请孩子用这个词说一句。',
};

@Injectable()
export class ReportsService {
  constructor(private readonly store: DataStore, private readonly prisma: PrismaService) {}

  async weekly(parent: ParentUser) {
    const child = parent.currentChildId
      ? await this.store.findChild(parent.currentChildId)
      : undefined;
    const now = new Date();
    const today = shanghaiDate(now);
    const days = Array.from({ length: 7 }, (_, index) =>
      addDays(today, index - 6),
    );

    const period = { start: days[0], end: today };
    if (!child || child.parentId !== parent.id) {
      return {
        child: null,
        period,
        delayedRecall: { total: 0, correct: 0, accuracy: null },
        recallCoverage: { assessed: 0, eligible: 0 },
        recallWindows: ASSESSMENT_DAYS.map(emptyWindow),
        skills: LEARNING_SKILLS.map(skill => ({ skill, attempted: 0, secure: 0 })),
        contextEvidence: [],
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
      where: { childId: child.id, day: { gte: period.start, lte: period.end }, diagnosticOnly: false },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      select: { day: true, correct: true, wordId: true, errorKind: true, recallAssessment: true, assessmentDays: true, outsideWindow: true, assisted: true },
    });
    const cohort = { childId: child.id, word: { retired: false }, createdAt: { lte: new Date(now.getTime() - 7 * DAY_MS) } };
    const [eligible, assessed] = await Promise.all([
      this.prisma.reviewState.count({ where: cohort }),
      this.prisma.reviewState.count({ where: { ...cohort, recallAssessedAt: { not: null } } }),
    ]);
    // Keep historical seven-day cards compatible while showing new, audited
    // assessment windows in a separate breakdown.
    const recalls = inRange.filter(item =>
      item.recallAssessment && item.assessmentDays !== 30 && !item.outsideWindow && !item.assisted,
    );
    const from = new Date(period.start + 'T00:00:00+08:00');
    const scope = { childId: child.id, word: { retired: false } };
    const [samples, skillCounts, secureCounts, contextCounts] = await Promise.all([
      this.prisma.studyAttempt.findMany({
        where: { ...scope, assessmentCohortDay: { gte: period.start, lte: period.end } },
        select: { assessmentDays: true, correct: true, assisted: true, recentExposure: true, outsideWindow: true },
      }),
      this.prisma.wordSkillState.groupBy({ by: ['skill'], where: scope, _count: { _all: true } }),
      this.prisma.wordSkillState.groupBy({
        by: ['skill'], where: { ...scope, independentStreak: { gte: 2 }, dueAt: { gt: now } }, _count: { _all: true },
      }),
      this.prisma.roomContextEvidence.groupBy({
        by: ['activity'], where: { childId: child.id, completedAt: { gte: from, lte: now } },
        _count: { _all: true }, _sum: { independentCorrect: true, assisted: true, stepCount: true },
      }),
    ]);
    const recallWindows = await Promise.all(ASSESSMENT_DAYS.map(async days => {
      const assigned = await this.prisma.reviewState.count({
        where: {
          ...scope, createdAt: {
            gte: new Date(from.getTime() - days * DAY_MS),
            lte: new Date(now.getTime() - days * DAY_MS),
          },
        },
      });
      const shots = samples.filter(sample => sample.assessmentDays === days);
      const timely = shots.filter(sample => !sample.outsideWindow);
      const clean = timely.filter(sample => !sample.assisted && !sample.recentExposure);
      return {
        days, assigned, tested: timely.length,
        independentCorrect: timely.filter(sample => sample.correct && !sample.assisted).length,
        recentExposure: timely.filter(sample => sample.recentExposure).length,
        cleanSample: clean.length, cleanCorrect: clean.filter(sample => sample.correct).length,
        late: shots.length - timely.length,
      };
    }));
    const skills = LEARNING_SKILLS.map(skill => ({
      skill,
      attempted: skillCounts.find(row => row.skill === skill)?._count._all ?? 0,
      secure: secureCounts.find(row => row.skill === skill)?._count._all ?? 0,
    }));
    const contextEvidence = contextCounts.map(row => ({
      activity: row.activity, completed: row._count._all, steps: row._sum.stepCount ?? 0,
      independentCorrect: row._sum.independentCorrect ?? 0, assisted: row._sum.assisted ?? 0,
    }));
    const recalled = recalls.filter((item) => item.correct).length;
    const correct = inRange.filter((item) => item.correct).length;
    const activeDays = new Set(inRange.map((item) => item.day)).size;
    const counts = new Map<string, number>();
    const errorCounts = new Map<string, number>();
    for (const item of inRange) {
      counts.set(item.day, (counts.get(item.day) ?? 0) + 1);
      if (!item.correct) errorCounts.set(item.wordId, (errorCounts.get(item.wordId) ?? 0) + 1);
    }

    const ranking = [...errorCounts].sort(([firstId, firstCount], [secondId, secondCount]) =>
      secondCount - firstCount || firstId.localeCompare(secondId),
    ).slice(0, 5);
    const latestMiss = inRange.find(item => !item.correct && !item.recallAssessment && item.errorKind && support[item.errorKind]);
    const wordIds = ranking.map(([wordId]) => wordId);
    if (latestMiss) wordIds.push(latestMiss.wordId);
    const words = wordIds.length ? await this.prisma.word.findMany({
      where: { id: { in: wordIds } }, select: { id: true, spelling: true, meaning: true, retired: true },
    }) : [];
    const wordById = new Map(words.map(word => [word.id, word]));
    const wrongTop = ranking.flatMap(([wordId, wrongCount]) => {
      const word = wordById.get(wordId);
      return word ? [{ spelling: word.spelling, meaning: word.meaning, wrongCount }] : [];
    });
    const suggestionWord = latestMiss && wordById.get(latestMiss.wordId);
    const suggestedWords = ranking.filter(([wordId]) => wordById.get(wordId)?.retired === false).slice(0, 3)
      .map(([wordId]) => wordById.get(wordId)!.spelling);

    return {
      child: toPublicChild(child),
      period,
      delayedRecall: { total: recalls.length, correct: recalled, accuracy: recalls.length ? Math.round(recalled / recalls.length * 100) : null },
      recallCoverage: { assessed, eligible },
      recallWindows,
      skills,
      contextEvidence,
      practiceSuggestion: latestMiss?.errorKind && suggestionWord && !suggestionWord.retired
        ? '今晚练 ' + suggestionWord.spelling + '。' + support[latestMiss.errorKind]
        : suggestedWords.length
        ? '今晚陪练两分钟：' + suggestedWords.join('、') + '。先读中文，让孩子自己说英文。'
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
