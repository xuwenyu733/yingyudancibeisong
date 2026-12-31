import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { WalletService } from './wallet.service';
import { SHOP_CATALOG } from '../data/seed';

// Only publish items with an implemented, server-approved room preset.
function supported(item: {id: string; category: string}) {
  return SHOP_CATALOG.some(slot=>slot.id===item.id && slot.category===item.category);
}

@Injectable()
export class ShopService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wallet: WalletService,
  ) {}

  async listCatalog(childId: string) {
    const items = await this.prisma.shopItem.findMany({
      where: { active: true },
      orderBy: [{ price: 'asc' }, { id: 'asc' }],
    });
    const owned = await this.prisma.inventoryItem.findMany({
      where: { childId },
    });
    const itemsById = new Map(owned.map((row) => [row.itemId, row]));
    return {
      balance: await this.wallet.getBalance(childId),
      items: items.filter(supported).map((item) => ({
        id: item.id,
        name: item.name,
        category: item.category,
        price: item.price,
        desc: item.desc,
        roomAction: safeJson(item.roomAction),
        owned: itemsById.has(item.id),
        equipped: itemsById.get(item.id)?.equipped ?? false,
      })),
    };
  }

  async buy(childId: string, itemId: string, expectedPrice?: number) {
    // Spending, ownership and outfit selection share a transaction. A retried
    // purchase cannot leave a debit without the item or reset a newer outfit.
    return this.prisma.$transaction(async db => {
      const item = await db.shopItem.findUnique({ where: { id: itemId } });
      if (!item) throw new NotFoundException('商品已下架，请刷新商城。');
      const key = { childId_itemId: { childId, itemId } };
      const existing = await db.inventoryItem.findUnique({ where: key });
      if (existing) {
        const current = await db.wallet.findUnique({ where: { childId } });
        return { alreadyOwned: true, balance: current?.balance ?? 0, item: this.toPublicItem(item, true) };
      }
      if (!item.active || !supported(item)) throw new NotFoundException('商品已下架，请刷新商城。');
      if (expectedPrice !== undefined && expectedPrice !== item.price) {
        throw new ConflictException('兑换价格已变化，未扣积分。请按新价格重新确认。');
      }
      const paid = await this.wallet.debit({
        childId, eventId: `buy:${childId}:${itemId}`, amount: item.price, reason: `兑换 ${item.name}`,
      }, db);
      await db.inventoryItem.upsert({ where: key, create: { childId, itemId }, update: {} });
      if (item.category === 'outfit') await this.activate(db, childId, itemId, true);
      return {
        alreadyOwned: !!existing, applied: paid.applied, balance: paid.balance,
        inventoryId: `${childId}:${itemId}`, item: this.toPublicItem(item, true),
      };
    });
  }

  async listInventory(childId: string) {
    const rows = await this.prisma.inventoryItem.findMany({
      where: { childId },
      include: { item: true },
      orderBy: [{ createdAt: 'desc' }, { itemId: 'asc' }],
    });
    return {
      balance: await this.wallet.getBalance(childId),
      items: rows.map((row) => ({
        ...this.toPublicItem(row.item, true),
        equipped: row.equipped,
        usable:supported(row.item),
        acquiredAt: row.createdAt.toISOString(),
      })),
    };
  }

  async equip(childId: string, itemId: string, enabled = true) {
    await this.prisma.$transaction(db => this.activate(db, childId, itemId, enabled));
    return this.listInventory(childId);
  }

  private async activate(db: Prisma.TransactionClient, childId: string, itemId: string, enabled: boolean) {
    const where = { childId_itemId: { childId, itemId } };
    const row = await db.inventoryItem.findUnique({ where, include: { item: true } });
    if (!row) throw new BadRequestException('还没有这个物品，先去商城兑换吧');
    if (!supported(row.item)) throw new BadRequestException('这件旧物品仍在背包，当前版本暂不能使用。');
    if (!enabled && itemId !== 'lamp-night') throw new BadRequestException('这个物品不能关闭');
    if (row.item.category === 'outfit') {
      await db.inventoryItem.updateMany({
        where: { childId, item: { category: 'outfit' }, equipped: true, NOT: { itemId } },
        data: { equipped: false },
      });
    }
    const last = await db.inventoryItem.aggregate({ where: { childId }, _max: { presetVersion: true } });
    await db.inventoryItem.update({
      where, data: { equipped: enabled, presetVersion: (last._max.presetVersion ?? 0) + 1 },
    });
  }

  // The room receives only named, owned presets. Never send arbitrary catalog
  // transforms or balance changes through this channel.
  async roomStyle(childId: string) {
    const rows = await this.prisma.inventoryItem.findMany({
      where: { childId, presetVersion: { gt: 0 } },
      select: { itemId: true, equipped: true, presetVersion: true },
      orderBy: [{ presetVersion: 'desc' }, { itemId: 'asc' }],
    });
    if (!rows.length) return undefined;
    const active = (id: string) => rows.find(row => row.itemId === id && row.equipped)?.presetVersion ?? 0;
    const outfit = rows.find(row => row.equipped && ['outfit-pink', 'outfit-mint', 'outfit-default'].includes(row.itemId));
    return {
      revision: rows[0].presetVersion, outfit: outfit?.itemId.slice(7) ?? 'default',
      night: !!active('lamp-night'), table: active('table-center'), sofa: active('sofa-left'),
    };
  }

  private toPublicItem(
    item: {
      id: string;
      name: string;
      category: string;
      price: number;
      desc: string;
      roomAction: string;
    },
    owned: boolean,
  ) {
    return {
      id: item.id,
      name: item.name,
      category: item.category,
      price: item.price,
      desc: item.desc,
      roomAction: safeJson(item.roomAction),
      owned,
    };
  }
}

function safeJson(raw: string) {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}
