import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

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

    const amount = Math.floor(params.amount);
    const { childId, eventId, reason } = params;
    const existing = await db.walletLedger.findUnique({ where: { eventId } });
    if (existing) return { balance: existing.balanceAfter, applied: false, delta: existing.delta };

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
  }): Promise<{ balance: number; applied: boolean; delta: number }> {
    const amount = Math.floor(params.amount);
    if (amount < 0) throw new BadRequestException('扣款金额无效');

    const existing = await this.prisma.walletLedger.findUnique({
      where: { eventId: params.eventId },
    });
    if (existing) {
      return {
        balance: existing.balanceAfter,
        applied: false,
        delta: existing.delta,
      };
    }

    if (amount === 0) {
      const balance = await this.getBalance(params.childId);
      return { balance, applied: false, delta: 0 };
    }

    return this.prisma.$transaction(async (tx) => {
      const dup = await tx.walletLedger.findUnique({
        where: { eventId: params.eventId },
      });
      if (dup) {
        return { balance: dup.balanceAfter, applied: false, delta: dup.delta };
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
    });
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
    const ledger = page.slice(0, 128);
    return { ledger, nextCursor: ledger.at(-1)?.sequence ?? after, hasMore: page.length > ledger.length };
  }

  async listLedger(childId: string, take = 30) {
    const rows = await this.prisma.walletLedger.findMany({
      where: { childId },
      orderBy: { createdAt: 'desc' },
      take,
    });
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
