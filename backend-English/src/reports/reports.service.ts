import { toPublicWord } from '../common/word';
import { Injectable } from '@nestjs/common';
import { addDays, shanghaiDate } from '../common/day';
import { ParentUser, toPublicChild } from '../domain/types';
import { DataStore } from '../store/data.store';
import { PrismaService } from '../prisma/prisma.service';
import { recentPace } from '../study/recall-pace';
import { weeklyTraining } from '../study/skill-training';
import { dailyRecommendation } from '../study/review-pace';
import { recentUnitTest, unitExposures } from '../study/unit-exposure';
import { ASSESSMENT_DAYS, ASSESSMENT_WINDOW_MS, DAY_MS, LEARNING_SKILLS, matchesRecallContent } from '../study/learning-evidence';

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
        practiceStats: {distinctWords:0,reviewAttempts:0,recoveredWords:0},
        accuracy: 0,
        activeDays: 0,
        streak: 0,
        wrongWordCount: 0,
        wrongTop: [],
        daily: days.map((date) => ({ date, count: 0 })),
      };
    }

    const weekly = await this.prisma.studyAttempt.findMany({
      where: { childId: child.id, day: { gte: period.start, lte: period.end }, diagnosticOnly: false },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      select: { day: true,createdAt:true, spellingSnapshot:true,meaningSnapshot:true,review:true,exercise: true, freshContext:true, correct: true, wordId: true, answerSupport: true, errorKind: true, recallAssessment: true, assessmentDays: true, outsideWindow: true, assisted: true },
    });
    // Assessments and room activities have their own denominators. Keep the
    // practice totals consistent with today's plan and the parent chart.
    const inRange = weekly.filter(attempt => !attempt.recallAssessment);
    const training = weeklyTraining(inRange);
    const silentReading = inRange.filter(row => row.exercise === 'listen' && row.answerSupport === 'reading').length;
    const newPrompts = inRange.filter(row => row.exercise === 'context' && row.freshContext && !row.assisted);
    const trainingBreakdown = {
      silentReading, other:inRange.length - silentReading - training.reduce((sum,row)=>sum+row.attempted,0),
      freshAttempted:newPrompts.length, freshCorrect:newPrompts.filter(row=>row.correct).length,
    };
    const firstAttempts = { independent: 0, choice: 0, hint: 0, reading: 0, unknown: 0, missed: 0 };
    for (const item of inRange) {
      if (!item.correct) { firstAttempts.missed++; continue; }
      const support = item.answerSupport;
      if (support === 'independent' || support === 'choice' || support === 'hint' || support === 'reading') {
        firstAttempts[support]++;
      } else firstAttempts.unknown++;
    }
    const cohort = { childId: child.id, word: { retired: false }, createdAt: { lte: new Date(now.getTime() - 7 * DAY_MS) } };
    const forecastDays = Array.from({ length: 7 }, (_, i) => addDays(today, i + 1));
    const [reviewLoad, eligible, assessed, planned, firstLearned] = await Promise.all([
      this.store.reviewLoad(child, today),
      this.prisma.reviewState.count({ where: cohort }),
      this.prisma.reviewState.count({ where: { ...cohort, recallAssessedAt: { not: null } } }),
      this.prisma.reviewState.findMany({
        where: { childId: child.id, word: { retired:false }, nextReviewAt: {
          gte: new Date(forecastDays[0] + 'T00:00:00+08:00'),
          lt: new Date(addDays(today,8) + 'T00:00:00+08:00'),
        } }, select: { nextReviewAt: true },
      }),
      this.prisma.reviewState.findFirst({ where: {childId:child.id,word:{retired:false}}, select:{wordId:true} }),
    ]);
    const buckets = new Map<string, number>();
    for (const row of planned) {
      const key = shanghaiDate(row.nextReviewAt);
      buckets.set(key, (buckets.get(key) ?? 0) + 1);
    }
    const cap = this.store.resolveDailyNewLimit(child);
    const upcoming = {
      days: forecastDays.map(day => ({ day, count: buckets.get(day) ?? 0 })),
      dailyLimit: reviewLoad.reviewLimit, carry: Math.max(0,reviewLoad.due - Math.max(0,reviewLoad.reviewLimit - reviewLoad.reviewed)),
      recommended: dailyRecommendation(cap,reviewLoad.introduced,reviewLoad.capacity,true),
      target:cap, adaptive:!!child.paceWithReviews, hasLearned:!!firstLearned,
    };
    // Keep historical seven-day cards compatible while showing new, audited
    // assessment windows in a separate breakdown.
    const recalls = weekly.filter(item =>
      item.recallAssessment && item.assessmentDays !== 30 && !item.outsideWindow && !item.assisted,
    );
    const from = new Date(period.start + 'T00:00:00+08:00');
    const scope = { childId: child.id, word: { retired: false } };
    const [samples, skillCounts, secureCounts, contextCounts, recallPace] = await Promise.all([
      this.prisma.studyAttempt.findMany({
        where: { ...scope, diagnosticOnly: false, recallAssessment: true, assessmentCohortDay: { gte: period.start, lte: period.end } },
        select: { wordId: true, createdAt: true, word: { select: { unitId: true } },
          assessmentDays: true, correct: true, assisted: true, recentExposure: true, outsideWindow: true, lateSyncPending:true, exposureGapSeconds:true, answerSupport:true },
      }),
      this.prisma.wordSkillState.groupBy({ by: ['skill'], where: scope, _count: { _all: true } }),
      this.prisma.wordSkillState.groupBy({
        by: ['skill'], where: { ...scope, independentStreak: { gte: 2 }, lastError:null, dueAt: { gt: now } }, _count: { _all: true },
      }),
      this.prisma.roomContextEvidence.groupBy({
        by: ['activity'], where: { childId: child.id, completedAt: { gte: from, lte: now } },
        _count: { _all: true }, _sum: { independentCorrect: true, assisted: true, stepCount: true },
      }),
      recentPace(this.prisma, child.id, now),
    ]);
    const papers = await unitExposures(this.prisma, child.id, samples.map(s => s.word.unitId));
    for (const s of samples) {
      if (recentUnitTest(papers.get(s.wordId), s.createdAt)) s.recentExposure = true;
    }
    const recallWindows = await Promise.all(ASSESSMENT_DAYS.map(async days => {
      const cohort = await this.prisma.reviewState.findMany({
        where: {
          ...scope, createdAt: {
            gte: new Date(from.getTime() - days * DAY_MS),
            lte: new Date(now.getTime() - days * DAY_MS),
          },
        },
        select: { wordId:true, createdAt:true, recallAssessedAt:true, recall30AssessedAt:true },
      });
      const assigned = cohort.length;
      const byId = new Map(cohort.map(row => [row.wordId,row]));
      const shots = samples.filter(sample => sample.assessmentDays === days && byId.has(sample.wordId));
      const timely = shots.filter(sample => !sample.outsideWindow);
      const clean = timely.filter(sample => !sample.assisted && !sample.recentExposure &&
        sample.answerSupport === 'independent' && (sample.exposureGapSeconds ?? 0) >= 86400);
      // A seven-day paper can arrive long after the thirty-day probe. A
      // later upload is not evidence of an earlier sitting at that point.
      const isolated = days === 30 ? clean.filter(sample => {
        const earlier = byId.get(sample.wordId)?.recallAssessedAt;
        return !earlier || earlier > sample.createdAt;
      }) : [];
      const remaining = cohort.filter(row => !(days === 7 ? row.recallAssessedAt : row.recall30AssessedAt));
      const closes = remaining.map(row => row.createdAt.getTime() + days * DAY_MS + ASSESSMENT_WINDOW_MS)
        .filter(stamp => stamp > now.getTime());
      return {
        days, assigned, tested: timely.length,
        pending:closes.length, missed:remaining.length - closes.length,
        nextClose:closes.length ? new Date(Math.min(...closes)).toISOString() : undefined,
        ...(days === 30 ? { withoutEarlierTest:isolated.length, withoutEarlierCorrect:isolated.filter(s=>s.correct).length } : {}),
        independentCorrect: timely.filter(sample => sample.correct && !sample.assisted).length,
        recentExposure: timely.filter(sample => sample.recentExposure).length,
        cleanSample: clean.length, cleanCorrect: clean.filter(sample => sample.correct).length,
        late: shots.filter(sample => sample.outsideWindow && !sample.lateSyncPending).length,
        lateSyncPending:shots.filter(sample => sample.outsideWindow && sample.lateSyncPending).length,
        unknownExposure:timely.filter(sample => sample.exposureGapSeconds == null && !sample.recentExposure).length,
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
    const counts = new Map<string, number>();
    const errorCounts = new Map<string, number>();
    const latestMissByWord = new Map<string, (typeof inRange)[number]>();
    const independentByWord = new Map<string, (typeof inRange)[number]>();
    const wordsSeen = new Set<string>();
    let reviewAttempts=0;
    // Input is newest first. A choice or a hint is useful practice, but
    // cannot stand in for a later independent answer to the same content.
    for (const item of inRange) {
      wordsSeen.add(item.wordId);
      if (item.review) reviewAttempts++;
      counts.set(item.day, (counts.get(item.day) ?? 0) + 1);
      if (!item.correct) {
        errorCounts.set(item.wordId, (errorCounts.get(item.wordId) ?? 0) + 1);
        if (!latestMissByWord.has(item.wordId)) latestMissByWord.set(item.wordId,item);
      } else if (item.answerSupport==='independent' && !item.assisted && !independentByWord.has(item.wordId)) {
        independentByWord.set(item.wordId,item);
      }
    }
    const activeDays = counts.size;
    const assessmentOnlyDays = new Set(weekly.filter(a=>a.recallAssessment && !counts.has(a.day)).map(a=>a.day)).size;
    const assessmentErrors=new Map<string,(typeof weekly)[number]>();
    for (const attempt of weekly) {
      if(!attempt.recallAssessment || attempt.correct || attempt.outsideWindow)continue;
      const later=independentByWord.get(attempt.wordId);
      if((!later || later.createdAt<=attempt.createdAt) && !assessmentErrors.has(attempt.wordId)){
        assessmentErrors.set(attempt.wordId,attempt);
      }
    }
    let recoveredWords=0;
    for (const [id,miss] of latestMissByWord) {
      const later=independentByWord.get(id);
      if(later && later.createdAt>miss.createdAt && miss.spellingSnapshot && miss.meaningSnapshot &&
        later.spellingSnapshot===miss.spellingSnapshot && later.meaningSnapshot===miss.meaningSnapshot)recoveredWords++;
    }
    const practiceStats={distinctWords:wordsSeen.size,reviewAttempts,recoveredWords};

    const ranking = [...errorCounts].sort(([firstId, firstCount], [secondId, secondCount]) =>
      secondCount - firstCount || firstId.localeCompare(secondId),
    ).slice(0, 5);
    // Recent mistakes first, followed by prompted and recognized answers.
    // Retire a card as soon as a later first attempt shows production.
    const recent = new Map<string, (typeof inRange)[number]>();
    const resolved = new Set<string>();
    for (const item of inRange) {
      if (resolved.has(item.wordId)) continue;
      const latest = recent.get(item.wordId);
      if (!latest || (item.correct && item.answerSupport === 'independent' && !latest.answerSupport) ||
          (!item.correct && latest.correct && !latest.answerSupport)) recent.set(item.wordId, item);
      // In an old record the answer format is unknown. Keep earlier misses
      // eligible unless a later writing success was explicitly recorded.
      if (!item.correct || item.answerSupport === 'independent') resolved.add(item.wordId);
    }
    const priority = (a: (typeof inRange)[number]) => !a.correct ? 0 :
      a.answerSupport === 'hint' || a.answerSupport === 'reading' ? 1 : 2;
    const candidates = [...recent.values()].filter(item => !item.correct ||
      (item.answerSupport && item.answerSupport !== 'independent'))
      .sort((a,b) => priority(a) - priority(b) || (errorCounts.get(b.wordId) ?? 0) - (errorCounts.get(a.wordId) ?? 0))
      ;
    const latestMiss = candidates.find(item => !item.correct && item.errorKind && support[item.errorKind]);
    const wordIds = [...new Set([...assessmentErrors.keys(), ...ranking.map(([wordId])=>wordId), ...candidates.map(item=>item.wordId)])];
    const words = wordIds.length ? await this.prisma.word.findMany({
      where: { id: { in: wordIds } }, select: { id:true, unitId:true,spelling:true,meaning:true,example:true,phonetic:true,retired:true },
    }) : [];
    const wordById = new Map(words.map(word => [word.id, word]));
    const wrongTop = ranking.flatMap(([wordId, wrongCount]) => {
      const word=wordById.get(wordId);
      const old=latestMissByWord.get(wordId);
      if(!word)return [];
      const meaning=old?.meaningSnapshot??word.meaning;
      const spelling=old?.spellingSnapshot??word.spelling;
      const changed=meaning!==word.meaning||spelling!==word.spelling;
      return [{id:word.id, spelling, meaning, wrongCount, ...(word.retired||changed ? {retired:true} :
        {audioUrl:toPublicWord(word).audioUrl}), ...(!old?.meaningSnapshot?{legacyMeaning:true}:{}),
        ...(changed?{revised:true}:{})}];
    });
    const suggestionWord = latestMiss && wordById.get(latestMiss.wordId);
    const names = new Set<string>();
    const missedAssessment=[...assessmentErrors].flatMap(([id,attempt])=>{
      const q=wordById.get(id);
      if(!q||q.retired||!matchesRecallContent(attempt,q))return [];
      return [{id:q.id,spelling:q.spelling,meaning:q.meaning,audioUrl:toPublicWord(q).audioUrl,reason:'小测后再练，不改原分'}];
    });
    const familyPractice = candidates.flatMap(item => {
      const word = wordById.get(item.wordId);
      if (!word || word.retired || !matchesRecallContent(item,word)) return [];
      const key = JSON.stringify([word.spelling.trim(),word.meaning.trim()]);
      if (names.has(key)) return [];
      names.add(key);
      return [{ id: word.id, spelling: word.spelling, meaning: word.meaning,audioUrl:toPublicWord(word).audioUrl,
        reason: !item.correct ? '这周答错过' : item.answerSupport === 'choice' ? '上次从选项中认对' : '上次借提示答对' }];
    }).concat(missedAssessment.filter(row=>!names.has(JSON.stringify([row.spelling.trim(),row.meaning.trim()])))).slice(0,3);

    return {
      child: toPublicChild(child),
      period, reviewLoad, recallPace, training, trainingBreakdown, upcoming,
      delayedRecall: { total: recalls.length, correct: recalled, accuracy: recalls.length ? Math.round(recalled / recalls.length * 100) : null },
      recallCoverage: { assessed, eligible },
      recallWindows,
      firstAttempts, familyPractice,assessmentOnlyDays,missedAssessment,
      historicalRecall:{ label:'按提交日统计的全部在测与历史词',timely:recalls.length,
        activeSubmitted:assessed,activeTimely:await this.prisma.studyAttempt.count({where:{
          ...scope,recallAssessment:true,diagnosticOnly:false,assessmentDays:7,outsideWindow:false,
        }})},
      skills,
      contextEvidence,
      practiceSuggestion: !inRange.length && missedAssessment.length
        ? '小测已完成，今晚可以陪孩子再写一次 '+missedAssessment[0].spelling+'，不改正式成绩。'
        : !inRange.length && assessmentOnlyDays ? '已完成记忆小测，可以挑一个词放进新句子里。'
        : latestMiss?.errorKind && suggestionWord && !suggestionWord.retired && matchesRecallContent(latestMiss,suggestionWord)
        ? '今晚练 ' + suggestionWord.spelling + '。' + support[latestMiss.errorKind]
        : familyPractice.length
        ? '先读中文，让孩子说出英文，再一起翻卡核对。'
        : inRange.length ? '让孩子挑一个学过的词，用它说一句英文。' : '和孩子一起完成今天的第一组练习。',
      studiedCount: inRange.length, practiceStats,
      accuracy:
        inRange.length === 0 ? 0 : Math.round((correct / inRange.length) * 100),
      activeDays,
      streak: await this.store.streak(child.id,today),
      // One entry per word ID in the reporting period, before the top-five cut.
      wrongWordCount: errorCounts.size,
      wrongTop,
      daily: days.map((date) => ({ date, count: counts.get(date) ?? 0 })),
    };
  }
}
