import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ledgerReader } from './ledger-read';

@Injectable()
export class WalletService {
  constructor(private readonly prisma: PrismaService) {}

  async getBalance(childId: string): Promise<number> {
    const wallet = await this.ensureWallet(childId);
    return wallet.balance;
  }

  async ensureWallet(childId: string) {
    return this.prisma.wallet.upsert({
      where: { childId },
      create: { childId, balance: 0 },
      update: {},
    });
  }

  /**
   * 幂等入账：相同 eventId 只生效一次，返回最终余额与本次是否新入账。
   */
  async credit(params: {
    childId: string;
    eventId: string;
    amount: number;
    reason: string;
  }, db?: Prisma.TransactionClient): Promise<{ balance: number; applied: boolean; delta: number }> {
    if (!db) return this.prisma.$transaction((tx) => this.credit(params, tx));

    const { childId, eventId, reason, amount } = params;
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > 2147483647) {
      throw new BadRequestException('积分数量无效');
    }
    const existing = await db.walletLedger.findUnique({ where: { eventId } });
    if (existing && (existing.childId !== childId || existing.delta !== amount || existing.reason !== reason)) {
      throw new ConflictException('操作编号已有其他积分记录，请核对孩子、数量和原因。');
    }
    const current = await db.wallet.findUnique({ where: { childId } });
    if (existing) return { balance: current?.balance ?? 0, applied: false, delta: existing.delta };
    if ((current?.balance ?? 0) > 2147483647 - amount) {
      throw new BadRequestException('积分余额将超过上限，本次未入账。');
    }

    const wallet = await db.wallet.upsert({
      where: { childId },
      create: { childId, balance: Math.max(0, amount) },
      update: amount > 0 ? { balance: { increment: amount } } : {},
    });
    if (amount <= 0) return { balance: wallet.balance, applied: false, delta: 0 };
    await db.walletLedger.create({
      data: { id: randomUUID(), childId, eventId, reason, balanceAfter: wallet.balance, delta: amount },
    });
    if (eventId.startsWith('study:' + childId + ':')) {
      await db.roomLearningCredit.create({ data: { childId, eventId, delta: amount } });
    }
    return { balance: wallet.balance, applied: true, delta: amount };
  }

  /**
   * 幂等扣款：余额不足抛错；相同 eventId 重复请求返回上次结果。
   */
  async debit(params: {
    childId: string;
    eventId: string;
    amount: number;
    reason: string;
  }, tx?: Prisma.TransactionClient): Promise<{ balance: number; applied: boolean; delta: number }> {
    const amount = Math.floor(params.amount);
    if (!Number.isSafeInteger(amount) || amount < 0) throw new BadRequestException('扣款金额无效');

    if (!tx) return this.prisma.$transaction(db => this.debit(params, db));
    const previous = await tx.walletLedger.findUnique({ where: { eventId: params.eventId } });
    if (previous && previous.childId !== params.childId) throw new BadRequestException('兑换记录与当前孩子不匹配');
    if (previous || amount === 0) {
      const current = await tx.wallet.findUnique({ where: { childId: params.childId } });
      return { balance: current?.balance ?? 0, applied: false, delta: previous?.delta ?? 0 };
    }
    const wallet = await tx.wallet.upsert({
      where: { childId: params.childId },
      create: { childId: params.childId, balance: 0 },
      update: {},
    });
    if (wallet.balance < amount) {
      throw new BadRequestException('积分不够啦，再去背几个词吧');
    }
    const balance = wallet.balance - amount;
    await tx.wallet.update({
      where: { childId: params.childId },
      data: { balance },
    });
    await tx.walletLedger.create({
      data: {
        id: randomUUID(),
        childId: params.childId,
        eventId: params.eventId,
        delta: -amount,
        balanceAfter: balance,
        reason: params.reason,
      },
    });
    return { balance, applied: true, delta: -amount };
  }

  // The immutable receipt owns the time for this exact learning event.
  // Read one batch for this child. Old receipts with no observation stay unknown.
  private async includePracticeTimes<T extends { eventId: string }>(childId: string, rows: T[]) {
    const prefix = 'study:' + childId + ':';
    const ids = rows.filter(row => row.eventId.startsWith(prefix)).map(row => row.eventId.slice(prefix.length));
    if (!ids.length) return rows;
    const records = await this.prisma.practiceSession.findMany({
      where: { childId, id: { in: ids }, result: { not: null } },
      select: { id: true, result: true },
    });
    const times = new Map<string, number>();
    for (const row of records) {
      try {
        if (!row.result) continue;
        const receipt = JSON.parse(row.result) as { eventId: string; activeSeconds: number };
        const seconds = receipt.activeSeconds;
        if (receipt.eventId === prefix + row.id && Number.isSafeInteger(seconds) && seconds >= 0 && seconds <= 14400) {
          times.set(receipt.eventId, seconds);
        }
      } catch { /* A legacy receipt must not block point reconciliation. */ }
    }
    return rows.map(row => times.has(row.eventId) ? { ...row, activeSeconds: times.get(row.eventId) } : row);
  }

  async listRoomCredits(childId: string, after: number) {
    if (!await this.prisma.roomLearningBackfill.findUnique({ where: { childId } })) {
      const prefix = 'study:' + childId + ':';
      await this.prisma.$transaction(async (db) => {
        const started = await db.$executeRaw`INSERT OR IGNORE INTO "RoomLearningBackfill" ("childId") VALUES (${childId})`;
        if (started) await db.$executeRaw`
          INSERT OR IGNORE INTO "RoomLearningCredit" ("childId", "eventId", "delta")
          SELECT "childId", "eventId", "delta" FROM "WalletLedger"
          WHERE "childId" = ${childId} AND "delta" > 0 AND substr("eventId", 1, length(${prefix})) = ${prefix}
          ORDER BY "createdAt", "id"`;
      });
    }
    const page = await this.prisma.roomLearningCredit.findMany({
      where: { childId, sequence: { gt: after } },
      orderBy: { sequence: 'asc' },
      take: 129,
      select: { sequence: true, eventId: true, delta: true },
    });
    const ledger = await this.includePracticeTimes(childId, page.slice(0, 128));
    return { ledger, nextCursor: ledger.at(-1)?.sequence ?? after, hasMore: page.length > ledger.length };
  }

  async balanceAndLedger(childId:string,before?:string) {
    return this.prisma.$transaction(async db=>{
      const wallet=await db.wallet.findUnique({where:{childId},select:{balance:true}});
      const rows=await this.listLedger(childId,31,before,db);
      // A credit and a debit may cancel out while the child reads page one.
      // Carry only the newest public row id, from this same wallet snapshot.
      const latestLedgerId=before===undefined ? rows[0]?.id : (await this.listLedger(childId,1,undefined,db))[0]?.id;
      return {balance:wallet?.balance??0,rows,latestLedgerId};
    });
  }

  async listLedger(childId: string, take = 30,before?:string,db:Prisma.TransactionClient=this.prisma) {
    if(before!==undefined && (typeof before!=='string'||!before||before.length>160))
      throw new BadRequestException('积分记录已变化，请重新读取。');
    // Both the installed and server stores use SQLite. Random IDs do not
    // preserve the ledger's insertion order when several events share a
    // timestamp. Resolve the public cursor inside the same child and use
    // the append order only as a local tiebreaker. Never export rowid.
    const readIds=ledgerReader(db);
    const ids=before===undefined
      ? await readIds`
        SELECT id FROM WalletLedger WHERE childId=${childId}
        ORDER BY createdAt DESC, rowid DESC LIMIT ${take}`
      : await readIds`
        SELECT entry.id FROM WalletLedger AS entry
        JOIN WalletLedger AS anchor ON anchor.id=${before} AND anchor.childId=entry.childId
        WHERE entry.childId=${childId}
          AND (entry.createdAt, entry.rowid) <= (anchor.createdAt, anchor.rowid)
        ORDER BY entry.createdAt DESC, entry.rowid DESC LIMIT ${take+1}`;
    if(before!==undefined && ids.shift()?.id!==before)
      throw new BadRequestException('积分记录已变化，请重新读取。');
    if(!ids.length)return [];
    // Let Prisma read dates in its platform-specific format.
    const rows = await db.walletLedger.findMany({
      where:{childId,id:{in:ids.map(row=>row.id)}},
    });
    const position=new Map(ids.map((row,i)=>[row.id,i]));
    rows.sort((a,b)=>position.get(a.id)!-position.get(b.id)!);
    return rows.map((row) => ({
      id: row.id,
      eventId: row.eventId,
      delta: row.delta,
      balanceAfter: row.balanceAfter,
      reason: row.reason,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async requireChild(childId: string) {
    const child = await this.prisma.child.findUnique({ where: { id: childId } });
    if (!child) throw new NotFoundException('孩子档案不存在');
    return child;
  }
}
