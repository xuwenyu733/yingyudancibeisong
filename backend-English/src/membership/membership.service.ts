import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes, randomUUID } from 'crypto';
import { OrderRecord, ParentUser } from '../domain/types';
import { WechatPayService } from '../pay/wechat-pay.service';
import { PrismaService } from '../prisma/prisma.service';
import { DataStore } from '../store/data.store';
import { CreateOrderDto } from './dto/create-order.dto';

@Injectable()
export class MembershipService {
  constructor(
    private readonly store: DataStore,
    private readonly wechatPay: WechatPayService,
    private readonly prisma: PrismaService,
  ) {}

  async plans() {
    const overrides = await this.store.listPlanOverrides();
    const map = new Map(overrides.map((item) => [item.planId, item]));
    const items = this.store.plans.map((plan) => {
      const over = map.get(plan.id);
      if (!over) return plan;
      return {
        id: over.planId,
        name: over.name,
        price: over.price,
        days: over.days,
        highlight: over.highlight,
        desc: over.desc,
      };
    });
    return { items };
  }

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
      wechatPayReady: this.wechatPay.isConfigured(),
      allowMock: process.env.NODE_ENV !== 'production' && !this.wechatPay.isConfigured(),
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

  async createOrder(parent: ParentUser, dto: CreateOrderDto) {
    const plan = (await this.plans()).items.find((item) => item.id === dto.planId);
    if (!plan) throw new NotFoundException('套餐不存在');
    if (
      (dto.expectedPrice !== undefined && dto.expectedPrice !== plan.price) ||
      (dto.expectedDays !== undefined && dto.expectedDays !== plan.days) ||
      (dto.expectedName !== undefined && dto.expectedName !== plan.name)
    ) {
      throw new ConflictException('套餐信息已更新，请重新确认价格和有效期。');
    }

    const outTradeNo = `WQ${Date.now()}${randomBytes(3).toString('hex')}`;
    const useWechat = this.wechatPay.isConfigured();
    if (!useWechat && process.env.NODE_ENV === "production") throw new ForbiddenException("正式支付暂不可用");

    const order: OrderRecord = {
      id: randomUUID(),
      parentId: parent.id,
      planId: plan.id,
      planName: plan.name,
      planDays: plan.days,
      amount: plan.price,
      status: 'pending',
      outTradeNo,
      channel: useWechat ? 'wechat' : 'mock',
      prepayId: null,
      transactionId: null,
      paidAt: null,
      createdAt: new Date().toISOString(),
    };

    let payParams: Record<string, string> | null = null;
    if (useWechat) {
      try {
        const prepay = await this.wechatPay.createJsapiPrepay({
          outTradeNo,
          description: `单词闯关-${plan.name}`,
          amountFen: plan.price,
          openid: parent.openid,
        });
        order.prepayId = prepay.prepayId;
        payParams = prepay.payParams as unknown as Record<string, string>;
      } catch (error) {
        // 真实微信失败时仍落单，便于排查；客户端可走补单或改 mock（非生产）
        order.channel = 'mock';
        if (process.env.NODE_ENV === 'production') {
          throw error;
        }
      }
    }

    await this.store.saveOrder(order);

    return {
      orderId: order.id,
      outTradeNo: order.outTradeNo,
      amount: order.amount,
      planName: order.planName,
      planDays: order.planDays,
      planId: order.planId,
      status: order.status,
      channel: order.channel,
      payMode: order.channel === 'wechat' && payParams ? 'wechat' : 'mock',
      allowMock:
        order.channel === 'mock' && process.env.NODE_ENV !== 'production',
      payParams,
      wechatPayReady: this.wechatPay.isConfigured(),
    };
  }

  async mockPay(parent: ParentUser, orderId: string) {
    if (process.env.NODE_ENV === 'production') {
      throw new ForbiddenException('正式环境请走微信支付');
    }

    const order = await this.requireOwnOrder(parent, orderId);
    if (order.channel !== 'mock') throw new ForbiddenException('请通过原支付渠道完成订单');
    if (order.status === 'paid') return this.status(parent);

    await this.markPaid(order, {
      transactionId: `mock_${order.id.slice(0, 8)}`,
      channel: 'mock',
    });
    return this.status(parent);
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
