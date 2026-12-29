import type { Prisma } from '@prisma/client';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { addDays, shanghaiDate } from '../common/day';
import { PrismaService } from '../prisma/prisma.service';
import { WalletService } from './wallet.service';

@Injectable()
export class MissionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wallet: WalletService,
  ) {}

  async status(childId: string) {
    const day = shanghaiDate();
    const checkIn = await this.prisma.dailyCheckIn.findUnique({
      where: { childId_day: { childId, day } },
    });
    const streak = checkIn
      ? checkIn.streak
      : await this.previewStreak(childId, day);
    const rewardPreview = this.checkInReward(streak);

    const defs = await this.prisma.dailyTaskDef.findMany({
      where: { active: true },
      orderBy: { sort: 'asc' },
    });
    const claims = await this.prisma.dailyTaskClaim.findMany({
      where: { childId, day },
    });
    const claimed = new Map(claims.map((row) => [row.taskId,row]));
    // Once granted, use historical terms even if the task is later edited or hidden.
    for(const row of claims) {
      if(!row.snapshot || defs.some(d=>d.id===row.taskId))continue;
      try{ const original=JSON.parse(row.snapshot); if(original.def?.id===row.taskId)defs.push(original.def); }catch{/* old receipt */}
    }
    const progressMap = await this.computeProgress(childId, day);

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
      tasks: defs.map((def) => {
        const claim=claimed.get(def.id);
        if(claim?.snapshot) {
          try{const snap=JSON.parse(claim.snapshot);if(snap.def?.id===def.id)def=snap.def;}catch{/* reward always comes from the receipt */}
        }
        const done=!!claim;
        const distinct=def.metric==='review_correct' && progressMap.known>=def.target;
        const progress = done?def.target:this.readProgress(progressMap, def.metric,def.target);
        const complete = done||progress >= def.target;
        return {
          id: def.id,
          key: def.key,
          metric: def.metric,
          title: def.title,
          desc:def.metric==='review_correct'&&!done ? (distinct?'每个复习词今天只记一次。':'学过的词还少，按实际答对题次计。'):def.desc,
          target: def.target,
          reward: claim?.reward ?? def.reward,
          progress: Math.min(progress, def.target),
          complete,
          claimed: done,
          claimable: complete && !done,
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

  async claimTask(childId: string, taskId: string,originalDay?:string) {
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
    const status=await this.status(childId).catch(()=>null);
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
    map:Record<'attempts'|'correct'|'review_correct'|'known'|'distinct',number>,
    metric: string,target:number,
  ) {
    if(metric==='review_correct' && map.known>=target)return map.distinct;
    if (metric === 'study_count') return map.attempts; // Already saved by the original admin form.
    if (metric === 'attempts' || metric === 'correct' || metric === 'review_correct') {
      return map[metric];
    }
    return 0;
  }

  private async computeProgress(childId: string, day: string, db: Prisma.TransactionClient = this.prisma) {
    // Use the mode saved with each answer. A later review state cannot tell
    // whether that particular attempt introduced the word or reviewed it.
    const rows = await db.studyAttempt.findMany({
      where: { childId, day, recallAssessment:false, diagnosticOnly:false },
      select: { correct:true, rating:true, review:true,wordId:true },
    });
    const known=await db.reviewState.count({where:{childId,word:{retired:false}}});
    const seen=new Set<string>();
    let correct = 0;
    let reviewCorrect = 0;
    for (const row of rows) {
      if (!row.correct && row.rating < 2) continue;
      correct += 1;
      if (row.review) {reviewCorrect += 1;seen.add(row.wordId);}
    }
    return { attempts:rows.length, correct, review_correct:reviewCorrect,known,distinct:seen.size };
  }
}
