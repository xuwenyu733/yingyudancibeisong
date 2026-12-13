import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrderRecord, ParentUser } from '../domain/types';
import { WechatPayService } from '../pay/wechat-pay.service';
import { PrismaService } from '../prisma/prisma.service';
import { DataStore } from '../store/data.store';

@Injectable()
export class MembershipService {
  constructor(
    private readonly store: DataStore,
    private readonly wechatPay: WechatPayService,
    private readonly prisma: PrismaService,
  ) {}

  async status(parent: ParentUser) {
    const membership = await this.store.getMembership(parent.id);
    const active = await this.store.isActiveMember(parent.id);
    const plan = membership
      ? this.store.plans.find((item) => item.id === membership.planId)
      : undefined;
    return {
      active,
      planId: active ? (membership?.planId ?? null) : null,
      planName: active ? (membership?.planName ?? plan?.name ?? null) : null,
      endAt: active ? (membership?.endAt ?? null) : null,
      wechatPayReady: false,
      allowMock: false,
    };
  }

  async listOrders(parent: ParentUser) {
    const items = await this.store.listOrders(parent.id);
    return {
      items: items.map((order) => this.toPublicOrder(order)),
    };
  }

  async getOrder(parent: ParentUser, orderId: string) {
    const order = await this.requireOwnOrder(parent, orderId);
    return this.toPublicOrder(order);
  }

  /** 主动查单补单（用户支付后轮询） */
  async syncOrder(parent: ParentUser, orderId: string) {
    const order = await this.requireOwnOrder(parent, orderId);
    if (order.status === 'paid') {
      return { order: this.toPublicOrder(order), membership: await this.status(parent) };
    }
    if (!order.outTradeNo || order.channel !== 'wechat') {
      return { order: this.toPublicOrder(order), membership: await this.status(parent) };
    }
    if (!this.wechatPay.isConfigured()) {
      throw new BadRequestException('微信支付未配置，无法查单');
    }

    const remote = await this.wechatPay.queryByOutTradeNo(order.outTradeNo);
    if (remote.trade_state === 'SUCCESS') {
      await this.markPaid(order, {
        transactionId: remote.transaction_id || null,
        channel: 'wechat',
        amountFen: remote.amount?.total,
      });
      const fresh = await this.store.findOrder(order.id);
      return {
        order: this.toPublicOrder(fresh!),
        membership: await this.status(parent),
      };
    }
    return { order: this.toPublicOrder(order), membership: await this.status(parent) };
  }

  async fulfillWechatPayment(input: {
    outTradeNo: string;
    transactionId: string;
    amountFen?: number;
  }) {
    const order = await this.store.findOrderByOutTradeNo(input.outTradeNo);
    if (!order) throw new NotFoundException('订单不存在');
    await this.markPaid(order, {
      transactionId: input.transactionId,
      channel: 'wechat',
      amountFen: input.amountFen,
    });
  }

  private async markPaid(
    order: OrderRecord,
    opts: {
      transactionId: string | null;
      channel: 'mock' | 'wechat';
      amountFen?: number;
    },
  ) {
    if (order.channel !== opts.channel) throw new BadRequestException('支付渠道与订单不一致');
    if (opts.channel === 'wechat' && (!opts.transactionId || opts.amountFen !== order.amount)) {
      throw new BadRequestException('支付金额或交易编号与订单不一致');
    }
    if (order.status === 'paid') {
      if (order.transactionId !== opts.transactionId) throw new BadRequestException('支付交易编号与已结算订单不一致');
      return;
    }

    const plan = this.store.plans.find((item) => item.id === order.planId);
    if (!plan) throw new NotFoundException('套餐不存在');
    const now = new Date();
    await this.prisma.$transaction(async (db) => {
      const reserved = await db.order.updateMany({
        where: { id: order.id, status: 'pending', channel: opts.channel },
        data: { status: 'paid', transactionId: opts.transactionId, paidAt: now },
      });
      if (!reserved.count) {
        const saved = await db.order.findUnique({ where: { id: order.id } });
        if (saved?.status !== 'paid' || saved.transactionId !== opts.transactionId) {
          throw new BadRequestException('订单状态或交易编号已变化');
        }
        return;
      }
      const current = await db.membership.findUnique({ where: { parentId: order.parentId } });
      const endAt = new Date(Math.max(now.getTime(), current?.endAt.getTime() ?? 0) + (order.planDays ?? plan.days) * 86_400_000);
      const membership = { planId: plan.id, planName: order.planName ?? plan.name, startAt: current && current.endAt > now ? current.startAt : now, endAt };
      await db.membership.upsert({ where: { parentId: order.parentId }, create: { parentId: order.parentId, ...membership }, update: membership });
    });
  }

  private async requireOwnOrder(parent: ParentUser, orderId: string) {
    const order = await this.store.findOrder(orderId);
    if (!order || order.parentId !== parent.id) {
      throw new NotFoundException('订单不存在');
    }
    return order;
  }

  private toPublicOrder(order: OrderRecord) {
    const plan = this.store.plans.find((item) => item.id === order.planId);
    return {
      id: order.id,
      planId: order.planId,
      planName: order.planName ?? plan?.name ?? order.planId,
      planDays: order.planDays ?? plan?.days,
      amount: order.amount,
      status: order.status,
      channel: order.channel,
      outTradeNo: order.outTradeNo,
      paidAt: order.paidAt,
      createdAt: order.createdAt,
    };
  }
}
