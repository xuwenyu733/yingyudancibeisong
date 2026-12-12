import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { shanghaiDate } from '../common/day';
import { ParentUser } from '../domain/types';
import { DataStore } from '../store/data.store';

@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);
  private accessToken: string | null = null;
  private accessTokenExpireAt = 0;

  constructor(private readonly store: DataStore) {}

  async status(parent: ParentUser) {
    const setting = await this.store.getReminder(parent.id);
    const child = parent.currentChildId
      ? await this.store.findChild(parent.currentChildId)
      : undefined;
    const studiedToday =
      child && child.parentId === parent.id
        ? (await this.store.countToday(child.id)) > 0
        : false;

    return {
      enabled: setting?.enabled ?? false,
      accepted: setting?.accepted ?? false,
      studiedToday,
      lastSentAt: setting?.lastSentAt ?? null,
      lastSentDay: setting?.lastSentDay ?? null,
      childName: child?.parentId === parent.id ? child.nickname : null,
      templateConfigured: Boolean(process.env.WECHAT_SUBSCRIBE_TEMPLATE_ID),
      mode: this.sendMode(),
    };
  }

  async setEnabled(parent: ParentUser, enabled: boolean) {
    await this.store.upsertReminder(parent.id, { enabled });
    return this.status(parent);
  }

  async markAccepted(parent: ParentUser) {
    await this.store.upsertReminder(parent.id, {
      enabled: true,
      accepted: true,
      acceptedAt: new Date(),
    });
    return this.status(parent);
  }

  async preview(parent: ParentUser) {
    const { childName, studiedToday } = await this.status(parent);
    const reason = !childName
      ? '添加孩子档案后，就能预览提醒。'
      : studiedToday
        ? '今天已经练习过了，不需要再提醒。'
        : `${childName}，今天还没练习。一起学几个词吧！`;
    return { parentId: parent.id, day: shanghaiDate(), status: 'mock', reason: '仅预览，未发送。' + reason };
  }

  async runDailyCheck() {
    const day = shanghaiDate();
    const settings = await this.store.listEnabledReminders();
    const summary = { day, checked: settings.length, sent: 0, skipped: 0, failed: 0, mock: 0 };
    for (const setting of settings) {
      const parent = await this.store.findParent(setting.parentId);
      const result = parent ? await this.sendForParent(parent, day) : 'skipped';
      summary[result]++;
    }
    return summary;
  }

  private async sendForParent(parent: ParentUser, day: string): Promise<'skipped' | 'mock' | 'failed' | 'sent'> {
    const setting = await this.store.getReminder(parent.id);
    if (!setting?.enabled || setting.lastSentDay === day) return 'skipped';
    const child = parent.currentChildId
      ? await this.store.findChild(parent.currentChildId)
      : undefined;
    if (!child || child.parentId !== parent.id || await this.store.countToday(child.id)) {
      return 'skipped';
    }
    // A simulation must never consume consent or the family's real delivery slot.
    if (this.sendMode() !== 'wechat') return 'mock';
    if (!setting.accepted || day !== shanghaiDate() ||
        !await this.store.claimReminder(parent.id, child.id, day)) return 'skipped';

    try {
      await this.sendWechatSubscribe(parent.openid, '今天的单词练习还没开始', '打开小程序，一起学几个词吧');
    } catch {
      // A failed request may have reached WeChat. Do not resend automatically.
      this.logger.warn('微信提醒未确认送达');
      await this.recordDelivery(parent.id, day, 'failed', '未确认送达，请在小程序重新授权');
      return 'failed';
    }
    await this.store.upsertReminder(parent.id, { lastSentAt: new Date(), lastSentDay: day });
    await this.recordDelivery(parent.id, day, 'sent', '微信订阅消息已发送');
    return 'sent';
  }

  private sendMode(): 'wechat' | 'mock' {
    const appId = process.env.WECHAT_APPID?.trim();
    const secret = process.env.WECHAT_SECRET?.trim();
    const templateId = process.env.WECHAT_SUBSCRIBE_TEMPLATE_ID?.trim();
    if (appId && secret && templateId && process.env.WECHAT_DEV_LOGIN !== '1') {
      return 'wechat';
    }
    return 'mock';
  }

  private async sendWechatSubscribe(
    openid: string,
    title: string,
    tip: string,
  ) {
    if (openid.startsWith('dev_')) {
      throw new Error('开发 openid 无法发送真实订阅消息');
    }

    const templateId = process.env.WECHAT_SUBSCRIBE_TEMPLATE_ID!.trim();
    const token = await this.getAccessToken();
    const response = await fetch(
      `https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=${token}`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(10_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          touser: openid,
          template_id: templateId,
          page: 'pages/home/index',
          data: {
            thing1: { value: title.slice(0, 20) },
            thing2: { value: tip.slice(0, 20) },
          },
        }),
      },
    );
    const data = (await response.json()) as {
      errcode?: number;
      errmsg?: string;
    };
    if (!response.ok || data.errcode !== 0) {
      throw new Error(data.errmsg || `微信错误码 ${data.errcode}`);
    }
  }

  private async getAccessToken(): Promise<string> {
    if (this.accessToken && Date.now() < this.accessTokenExpireAt) {
      return this.accessToken;
    }

    const appId = process.env.WECHAT_APPID!.trim();
    const secret = process.env.WECHAT_SECRET!.trim();
    const response = await fetch(
      'https://api.weixin.qq.com/cgi-bin/token' +
        `?grant_type=client_credential&appid=${encodeURIComponent(appId)}` +
        `&secret=${encodeURIComponent(secret)}`,
      { signal: AbortSignal.timeout(10_000) },
    );
    const data = (await response.json()) as {
      access_token?: string;
      expires_in?: number;
      errmsg?: string;
    };
    if (!response.ok || typeof data.access_token !== 'string' || !data.access_token) {
      throw new Error(data.errmsg || '获取 access_token 失败');
    }
    this.accessToken = data.access_token;
    this.accessTokenExpireAt =
      Date.now() + Math.max(60, (data.expires_in ?? 7200) - 120) * 1000;
    return this.accessToken;
  }

  private async recordDelivery(
    parentId: string,
    day: string,
    status: string,
    reason: string,
  ) {
    await this.store.addReminderLog({
      id: randomUUID(),
      parentId,
      day,
      status,
      reason,
    });
  }
}
