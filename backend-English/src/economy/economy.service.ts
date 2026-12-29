import { BadRequestException, Injectable } from '@nestjs/common';
import { ParentUser } from '../domain/types';
import { DataStore } from '../store/data.store';
import { MissionService } from './mission.service';
import { ShopService } from './shop.service';
import { WalletService } from './wallet.service';

@Injectable()
export class EconomyService {
  constructor(
    private readonly store: DataStore,
    private readonly wallets: WalletService,
    private readonly shop: ShopService,
    private readonly missions: MissionService,
  ) {}

  async getWallet(parent: ParentUser,cursor?:string) {
    const child = await this.requireChild(parent);
    const rows=await this.wallets.listLedger(child.id,31,cursor);
    return {
      childId: child.id,
      balance: await this.wallets.getBalance(child.id),
      ledger: rows.slice(0,30),
      nextLedgerCursor: rows.length>30?rows[29].id:undefined,
      roomStyle: await this.shop.roomStyle(child.id),
    };
  }

  async getRoomCredits(parent: ParentUser, after: number) {
    const child = await this.requireChild(parent);
    const [credits, roomStyle] = await Promise.all([
      this.wallets.listRoomCredits(child.id, after), this.shop.roomStyle(child.id),
    ]);
    return { childId: child.id, ...credits, roomStyle };
  }

  async catalog(parent: ParentUser) {
    const child = await this.requireChild(parent);
    return this.shop.listCatalog(child.id);
  }

  async buy(parent: ParentUser, itemId: string, expectedPrice?: number) {
    const child = await this.requireChild(parent);
    return this.shop.buy(child.id, itemId, expectedPrice);
  }

  async inventory(parent: ParentUser) {
    const child = await this.requireChild(parent);
    return this.shop.listInventory(child.id);
  }

  async equip(parent: ParentUser, itemId: string, enabled = true) {
    const child = await this.requireChild(parent);
    return this.shop.equip(child.id, itemId, enabled);
  }

  async missionStatus(parent: ParentUser) {
    const child = await this.requireChild(parent);
    return this.missions.status(child.id);
  }

  async checkIn(parent: ParentUser) {
    const child = await this.requireChild(parent);
    return this.missions.checkIn(child.id);
  }

  async claimTask(parent: ParentUser, taskId: string,day?:string) {
    const child = await this.requireChild(parent);
    return this.missions.claimTask(child.id, taskId,day);
  }

  private async requireChild(parent: ParentUser) {
    if (!parent.currentChildId) {
      throw new BadRequestException('请先创建孩子档案');
    }
    const child = await this.store.findChild(parent.currentChildId);
    if (!child || child.parentId !== parent.id) {
      throw new BadRequestException('请先创建孩子档案');
    }
    return child;
  }
}
