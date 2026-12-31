import type { DailyTaskDef, Prisma } from '@prisma/client';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { addDays, shanghaiDate } from '../common/day';
import { PrismaService } from '../prisma/prisma.service';
import { WalletService } from './wallet.service';

type Progress = {
  attempts: number;
  correct: number;
  known: number;
  distinct: number;
  knownAtRepeats: number[];
  reviewed: number;
  credited: Set<string>;
};

// A plan only explains the remaining opportunities. A parent may adjust
// tomorrow's or today's plan, but that must never erase earned progress.
type DayPlan = {
  reviewLimit: number;
  newRemaining(day: string): Promise<number>;
};

function isRecord(value:unknown): value is Record<string,unknown> {
  return typeof value==='object' && value!==null && !Array.isArray(value);
}

// A legacy snapshot may be partial or malformed. Only restore display terms
// belonging to this task. The claim row always owns the actual reward.
function receiptTerms(snapshot:string|null|undefined, current:DailyTaskDef): DailyTaskDef {
  if (!snapshot) return current;
  let saved:unknown;
  try { saved=JSON.parse(snapshot); } catch { return current; }
  if (!isRecord(saved) || !isRecord(saved.def)) return current;
  const {id,key,title,desc,metric,target}=saved.def;
  if (id!==current.id || typeof key!=='string' || !key.trim() ||
      typeof title!=='string' || !title.trim() || typeof desc!=='string' ||
      typeof metric!=='string' || !['attempts','study_count','correct','review_correct'].includes(metric) ||
      typeof target!=='number' || !Number.isSafeInteger(target) || target<1 || target>2147483647) return current;
  return {...current,key,title,desc,metric,target};
}

@Injectable()
export class MissionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wallet: WalletService,
  ) {}

  async status(childId: string, plan?: DayPlan) {
    const day = shanghaiDate();
    const checkIn = await this.prisma.dailyCheckIn.findUnique({
      where: { childId_day: { childId, day } },
    });
    const streak = checkIn
      ? checkIn.streak
      : await this.previewStreak(childId, day);
    const rewardPreview = this.checkInReward(streak);

    // A disabled definition is still needed for the child's own receipt,
    // especially for older versions that did not store a snapshot.
    const receiptScope={childId,day};
    const defs = await this.prisma.dailyTaskDef.findMany({
      where: { OR:[{active:true},{claims:{some:receiptScope}}] },
      include:{claims:{where:receiptScope, select:{snapshot:true,reward:true}}},
      orderBy: [{ sort: 'asc' }, { id: 'asc' }],
    });
    const {progressMap, remainingReviews, picks} = await this.prisma.$transaction(async db=>{
      const progressMap=await this.computeProgress(childId,day,db);
      const remainingReviews=plan ? Math.max(0,plan.reviewLimit-progressMap.reviewed) : undefined;
      const needChoices=remainingReviews && progressMap.known && defs.some(def=>
        !def.claims.length && def.metric==='review_correct' &&
        this.readProgress(progressMap,def.metric,def.target)<def.target);
      const picks=needChoices ? await this.reviewChoices(db,childId,progressMap.credited) : [];
      return {progressMap,remainingReviews,picks};
    });
    const remainingNew=plan && defs.some(def=>!def.claims.length && def.metric!=='review_correct')
      ? await plan.newRemaining(day) : 0;

    return {
      childId,
      day,
      balance: await this.wallet.getBalance(childId),
      checkIn: {
        done: !!checkIn,
        streak: checkIn?.streak ?? streak,
        reward: checkIn?.reward ?? rewardPreview,
        rewardPreview,
      },
      tasks: defs.map((current) => {
        const claim=current.claims[0];
        const def=receiptTerms(claim?.snapshot,current);
        const done=!!claim;
        const progress = done?def.target:this.readProgress(progressMap, def.metric,def.target);
        const complete = done||progress >= def.target;
        let desc=def.desc;
        if(def.metric==='review_correct'&&!done){
          if(progressMap.known<def.target) desc='学过的词还少，按实际答对题次计。';
          else if(progress>progressMap.distinct) desc=complete?'之前答对的次数也算，已完成。':'之前的进度已保留，接下来请复习不同的词。';
          else desc='每个复习词今天只记一次。';
        }
        const reviewOnly=def.metric==='review_correct';
        const remainingCapacity=remainingReviews===undefined||complete ? undefined :
          remainingReviews+(reviewOnly ? 0 : remainingNew);
        return {
          id: def.id,
          key: def.key,
          metric: def.metric,
          title: def.title,
          desc,
          target: def.target,
          reward: claim?.reward ?? def.reward,
          progress: Math.min(progress, def.target),
          complete,
          claimed: done,
          claimable: complete && !done,
          ...(remainingCapacity===undefined ? {} : {remainingCapacity}),
          ...(remainingCapacity && reviewOnly && picks.length ? {
            suggestedReviewIds:picks.slice(0,Math.min(remainingCapacity,def.target-progress)),
          } : {}),
        };
      }),
    };
  }

  async checkIn(childId: string) {
    const day = shanghaiDate();
    return this.prisma.$transaction(async (db) => {
      const existing = await db.dailyCheckIn.findUnique({ where: { childId_day: { childId, day } } });
      if (existing) {
        const wallet = await db.wallet.findUnique({ where:{childId} });
        return { already:true, day, streak:existing.streak, reward:existing.reward, balance:wallet?.balance ?? 0 };
      }
      const streak = await this.previewStreak(childId, day, db);
      const reward = this.checkInReward(streak);
      await db.dailyCheckIn.create({ data: { childId, day, streak, reward } });
      const payout = await this.wallet.credit({
        childId, eventId: `checkin:${childId}:${day}`, amount:reward,
        reason: `每日签到 · 连续 ${streak} 天`,
      }, db);
      return { already:false, day, streak, reward:payout.delta, balance:payout.balance };
    });
  }

  async claimTask(childId: string, taskId: string,originalDay?:string,plan?:DayPlan) {
    const today=shanghaiDate();
    const day=originalDay??today;
    if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))throw new BadRequestException('请重新读取任务日期。');
    const receipt = await this.prisma.$transaction(async (db) => {
      const existing = await db.dailyTaskClaim.findUnique({
        where: { childId_taskId_day: { childId, taskId, day } },
      });
      if (existing) {
        const wallet = await db.wallet.findUnique({ where:{childId} });
        return { already:true, reward:existing.reward, balance:wallet?.balance ?? 0 };
      }
      if(day!==today)throw new BadRequestException('已跨天，未找到原日领奖记录，请重新查看今天的任务。');
      const def = await db.dailyTaskDef.findUnique({where:{id:taskId}});
      if (!def?.active) throw new NotFoundException('今天没有这项任务，请刷新任务列表。');
      const progress = this.readProgress(await this.computeProgress(childId,day,db),def.metric,def.target);
      if (progress < def.target) {
        throw new BadRequestException(`还差 ${def.target - progress} 次，完成后再来领奖吧。`);
      }
      await db.dailyTaskClaim.create({ data:{childId,taskId,day,reward:def.reward,snapshot:JSON.stringify({def})} });
      const payout = await this.wallet.credit({
        childId, eventId:`task:${childId}:${taskId}:${day}`, amount:def.reward,
        reason:`每日任务 · ${def.title}`,
      }, db);
      return { already:false, reward:payout.delta, balance:payout.balance };
    });
    const status=await this.status(childId,plan).catch(()=>null);
    return { ...receipt, day, status, ...(status?{}:{refreshPending:true}) };
  }

  private checkInReward(streak: number): number {
    return Math.min(30, 10 + Math.max(0, streak - 1) * 2);
  }

  private async previewStreak(childId: string, day: string, db: Prisma.TransactionClient = this.prisma): Promise<number> {
    const yesterday = addDays(day, -1);
    const prev = await db.dailyCheckIn.findUnique({
      where: { childId_day: { childId, day: yesterday } },
    });
    return prev ? prev.streak + 1 : 1;
  }

  private readProgress(
    map:Progress,
    metric: string,target:number,
  ) {
    if (metric==='review_correct') {
      return map.distinct + map.knownAtRepeats.filter(known=>known<target).length;
    }
    if (metric === 'study_count') return map.attempts; // Already saved by the original admin form.
    if (metric === 'attempts' || metric === 'correct') {
      return map[metric];
    }
    return 0;
  }

  private async reviewChoices(db:Prisma.TransactionClient, childId:string, credited:Set<string>) {
    // At most three suggestions. Keep the same due-word order as Home and
    // skip today's successes, even if they fill the first learned unit.
    // When a beginner has tried every known word, repetitions still count.
    const candidates=await db.reviewState.findMany({
      where:{childId,word:{retired:false}},
      select:{wordId:true},
      orderBy:[{nextReviewAt:'asc'},{box:'asc'},{lapses:'desc'},{lastStudiedAt:'asc'},{wordId:'asc'}],
      take:credited.size+3,
    });
    const available=candidates.filter(row=>!credited.has(row.wordId));
    return (available.length?available:candidates).slice(0,3).map(row=>row.wordId);
  }

  private async computeProgress(childId: string, day: string, db: Prisma.TransactionClient): Promise<Progress> {
    // Use the mode saved with each answer. A later review state cannot tell
    // whether that particular attempt introduced the word or reviewed it.
    const rows = await db.studyAttempt.findMany({
      where: { childId, day, recallAssessment:false, diagnosticOnly:false },
      select: { correct:true, rating:true, review:true,wordId:true,createdAt:true },
      orderBy: { createdAt:'asc' },
    });
    const known=await db.reviewState.count({where:{childId,word:{retired:false}}});
    const seen=new Set<string>();
    let correct = 0;
    const repeats: Date[] = [];
    for (const row of rows) {
      if (!row.correct && row.rating < 2) continue;
      correct += 1;
      if (row.review) {
        if (seen.has(row.wordId)) repeats.push(row.createdAt);
        seen.add(row.wordId);
      }
    }
    // Keep credit earned with a small vocabulary. Reconstruct how many
    // words were available at each repeat, not at the eventual claim. Use
    // receipt times: a late offline lesson can have an earlier study day.
    const later = repeats.length ? await db.studyAttempt.findMany({
      where:{childId,review:false,recallAssessment:false,diagnosticOnly:false,
        createdAt:{gt:repeats[0]},word:{retired:false}},
      distinct:['wordId'],select:{createdAt:true},orderBy:{createdAt:'asc'},
    }) : [];
    let introduced = 0;
    const knownAtRepeats = repeats.map(time=>{
      while (introduced<later.length && later[introduced].createdAt<=time) introduced++;
      return Math.max(0,known-(later.length-introduced));
    });
    return {attempts:rows.length,correct,known,distinct:seen.size,knownAtRepeats,
      reviewed:rows.filter(row=>row.review).length,credited:seen};
  }
}
