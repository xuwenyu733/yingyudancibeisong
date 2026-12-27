import { Injectable, Logger } from '@nestjs/common';
import { shanghaiDate } from '../common/day';
import { ParentUser } from '../domain/types';
import { DataStore } from '../store/data.store';

function shanghaiTime(now: Date) {
  return new Date(now.getTime() + 8 * 60 * 60_000).toISOString().slice(11, 16);
}

@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);
  private accessToken: string | null = null;
  private accessTokenExpireAt = 0;

  constructor(private readonly store: DataStore) {}

  async status(parent: ParentUser) {
    const day = shanghaiDate();
    const [setting, unstudiedCount] = await Promise.all([
      this.store.getReminder(parent.id),
      this.store.countUnstudiedChildren(parent.id, day),
    ]);
    const child = parent.currentChildId
      ? await this.store.findChild(parent.currentChildId)
      : undefined;
    const studiedToday =
      child && child.parentId === parent.id
        ? (await this.store.countToday(child.id, day)) > 0
        : false;

    return {
      reminderTime: setting?.reminderTime ?? null,
      unstudiedCount,
      enabled: setting?.enabled ?? false,
      accepted: setting?.accepted ?? false,
      studiedToday,
      lastSentAt: setting?.lastSentAt ?? null,
      lastSentDay: setting?.lastSentDay ?? null,
      childName: child?.parentId === parent.id ? child.nickname : null,
      templateConfigured: Boolean(process.env.WECHAT_SUBSCRIBE_TEMPLATE_ID),
      mode: this.sendMode(parent),
    };
  }

  async setEnabled(parent: ParentUser, enabled?: boolean, reminderTime?: string) {
    await this.store.upsertReminder(parent.id, {
      enabled,
      ...(enabled === false ? { accepted:false, acceptedAt:null } : {}),
      reminderTime: reminderTime === undefined ? undefined : reminderTime || null,
    });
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
    const { childName, unstudiedCount, reminderTime } = await this.status(parent);
    const reason = unstudiedCount
      ? (reminderTime ? '北京时间 ' + reminderTime + ' 后检查。' : '') +
        '今天还有 ' + unstudiedCount + ' 个孩子未练习，全家合发一条提醒。'
      : childName ? '今天全家都练习过了，不需要再提醒。' : '添加孩子档案后，就能预览提醒。';
    return { parentId: parent.id, day: shanghaiDate(), status: 'mock', reason: '仅预览，未发送。' + reason };
  }

  async runDailyCheck(clock: () => Date = () => new Date(), scheduled = false) {
    const day = shanghaiDate(clock());
    const settings = await this.store.listEnabledReminders();
    const summary = { day, checked: settings.length, sent: 0, skipped: 0, failed: 0, mock: 0 };
    for (const setting of settings) {
      const now = clock();
      if (day !== shanghaiDate(now)) break;
      const start = setting.reminderTime ?? (scheduled ? '20:00' : null);
      if (setting.lastSentDay === day || (start && start > shanghaiTime(now))) {
        summary.skipped++;
        continue;
      }
      const parent = await this.store.findParent(setting.parentId);
      const result = parent ? await this.sendForParent(parent, day, clock, scheduled) : 'skipped';
      summary[result]++;
    }
    return summary;
  }

  private async sendForParent(parent: ParentUser, day: string, clock: () => Date, scheduled: boolean): Promise<'skipped' | 'mock' | 'failed' | 'sent'> {
    const setting = await this.store.getReminder(parent.id);
    if (!setting?.enabled || setting.lastSentDay === day) return 'skipped';
    const start = setting.reminderTime ?? (scheduled ? '20:00' : null);
    const now = shanghaiTime(clock());
    if ((start && start > now) || (scheduled && now >= '22:00')) return 'skipped';
    if (!await this.store.countUnstudiedChildren(parent.id, day)) return 'skipped';
    // A simulation must never consume consent or the family's real delivery slot.
    if (this.sendMode(parent) !== 'wechat') return 'mock';
    if (!setting.accepted || day !== shanghaiDate(clock())) return 'skipped';
    const receipt = await this.store.claimReminder(parent.id, day, setting.reminderTime);
    if (!receipt) return 'skipped';

    try {
      await this.sendWechatSubscribe(parent.openid, '今天还有未完成的单词练习', '打开小程序，一起学几个词吧');
    } catch {
      // A failed request may have reached WeChat. Do not resend automatically.
      this.logger.warn('微信提醒未确认送达');
      await this.store.finishReminder(receipt, parent.id, day);
      return 'failed';
    }
    await this.store.finishReminder(receipt, parent.id, day, clock());
    return 'sent';
  }

  private sendMode(parent: ParentUser): 'wechat' | 'mock' {
    if (/^(dev_|browser_|family_)/.test(parent.openid)) return 'mock';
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

}
