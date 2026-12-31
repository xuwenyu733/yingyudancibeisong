import { BadRequestException, ConflictException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { addDays, shanghaiDate } from '../common/day';
import { ParentUser } from '../domain/types';
import { DataStore } from '../store/data.store';
import { REMINDER_TIMES } from './reminder-times';

// Providers can return the same token text on successive refreshes. Compare
// the individual acquisition, so a late error cannot retire a newer grant.
type ReminderToken = { value: string; expiresAt: number };

function shanghaiTime(now: Date) {
  return new Date(now.getTime() + 8 * 60 * 60_000).toISOString().slice(11, 16);
}

@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);
  private accessToken?: ReminderToken;

  constructor(private readonly store: DataStore) {}

  async status(parent: ParentUser, day = shanghaiDate()) {
    const [setting, unstudiedCount, latest] = await Promise.all([

      this.store.getReminder(parent.id),
      this.store.countUnstudiedChildren(parent.id, day),
      this.store.reminderAttempt(parent.id,day),
    ]);
    const child = parent.currentChildId
      ? await this.store.findChild(parent.currentChildId)
      : undefined;
    const studiedToday =
      child && child.parentId === parent.id
        ? (await this.store.countToday(child.id, day)) > 0 || await this.store.completedUnitToday(child.id,day)
        : false;

    return {
      reminderTime: setting?.reminderTime ?? null, version:setting?.version??0,
      latestState: latest?.status==='sending' && Date.now()-latest.createdAt.getTime()>120000
        ? '待核对，今天不会再发' : latest ? ({sending:'处理中',sent:'今天已发送',failed:'未确认送达，今天不会再发'}[latest.status] || '待核对') : undefined,
      nextGrantDay: latest && setting?.accepted ? addDays(day,1) : undefined,
      unstudiedCount,
      enabled: setting?.enabled ?? false,
      accepted: setting?.accepted ?? false,
      studiedToday,
      lastSentAt: setting?.lastSentAt ?? null,
      lastSentDay: setting?.lastSentDay ?? null,
      childName: child?.parentId === parent.id ? child.nickname : null,
      ...this.subscriptionInfo(parent),
    };
  }

  private async saveSetting(parent:ParentUser,fields:Parameters<DataStore['saveReminderChoice']>[1],version?:number) {
    const saved=await this.store.saveReminderChoice(parent.id,fields,version);
    try { return await this.status(parent); }
    catch {
      return { version:saved.version,enabled:saved.enabled,accepted:saved.accepted,
        reminderTime:saved.reminderTime,lastSentDay:saved.lastSentDay,lastSentAt:saved.lastSentAt?.toISOString()??null,
        ...this.subscriptionInfo(parent),refreshPending:true,childName:null };
    }
  }

  async setEnabled(parent: ParentUser, enabled?: boolean, reminderTime?: string,version?:number) {
    if ((enabled === undefined && reminderTime === undefined) ||
        (enabled !== undefined && typeof enabled !== 'boolean') ||
        (reminderTime !== undefined && !REMINDER_TIMES.includes(reminderTime)) ||
        (version !== undefined && (!Number.isSafeInteger(version) || version < 0))) {
      throw new BadRequestException('请重新读取家庭提醒，选择有效的提醒时间。');
    }
    return this.saveSetting(parent,{
      enabled, ...(enabled===false?{accepted:false,acceptedAt:null}:{}),
      reminderTime:reminderTime===undefined?undefined:reminderTime||null
    },version);
  }

  private subscriptionInfo(parent: ParentUser) {
    const mode=this.sendMode(parent);
    const template=process.env.WECHAT_SUBSCRIBE_TEMPLATE_ID?.trim();
    // The public mini-program template is needed for a same-template receipt.
    // Never expose app credentials or the family WeChat identity.
    return {
      mode, templateConfigured:!!template,
      ...(mode==='wechat' ? {subscriptionTemplate:template} : {}),
    };
  }

  async markAccepted(parent: ParentUser,version?:number,templateId?:string) {
    if (version!==undefined && (!Number.isSafeInteger(version) || version<0))
      throw new BadRequestException('提醒版本无效，请重新读取。');
    if (process.env.NODE_ENV==='production' || templateId!==undefined) {
      const info=this.subscriptionInfo(parent);
      if (info.mode!=='wechat' || !info.subscriptionTemplate)
        throw new ServiceUnavailableException('当前账号或服务暂时无法订阅微信提醒，请稍后核对。');
      if (version===undefined || templateId!==info.subscriptionTemplate)
        throw new ConflictException('订阅配置已变化，请刷新并在新版小程序中重新确认。');
    }
    return this.saveSetting(parent,{enabled:true,accepted:true,acceptedAt:new Date()},version);
  }

  async preview(parent: ParentUser) {
    const now = new Date(), day = shanghaiDate(now);
    const { childName, unstudiedCount, reminderTime, enabled,mode,accepted, latestState } = await this.status(parent,day);
    const reason = unstudiedCount
      ? '今天还有 ' + unstudiedCount + ' 个孩子未练习，全家最多提醒一次。'
      : childName ? '今天全家都练习过了，不需要再提醒。' : '添加孩子档案后，就能预览提醒。';
    const status = !enabled ? '提醒已关闭。' : mode === 'mock' ? '此账号仅支持预览。' :
      latestState ? latestState+'。' : !accepted ? '需先在小程序授权。' :
      shanghaiTime(now)>='22:00' ? '今天的提醒时段已结束。' : '';
    const window = unstudiedCount ? '北京时间 '+(reminderTime ?? '20:00')+' 起检查，22:00 后不再发送。' : '';
    return { parentId: parent.id, day, status: 'mock', reason:'仅预览，未发送。'+status+reason+window };
  }

  async runDailyCheck(clock: () => Date = () => new Date()) {
    const started=clock(), day=shanghaiDate(started);
    const startTime=shanghaiTime(started);
    let batch=await this.store.reminderBatch(day,startTime);
    const due=batch.due ?? batch.rows.length;
    const summary={day,checked:batch.checked,sent:0,skipped:0,failed:0,mock:0,unscanned:0};
    let scanned=0;
    const open=()=>{
      const now=clock();
      return shanghaiDate(now)===day && shanghaiTime(now)>='19:00' && shanghaiTime(now)<'22:00';
    };
    for (;;) {
      const rows=batch.rows;
      let index=0;
      const work=async()=>{
        while(index<rows.length && open()){
          const setting=rows[index++];
          scanned++;
          try {
            const parent=await this.store.findParent(setting.parentId);
            const state=parent?await this.sendForParent(parent,day,clock):'skipped';
            summary[state]++;
          } catch {
            summary.failed++;
            this.logger.warn('本次家庭提醒未能完整核对，继续处理下一户。');
          }
        }
      };
      await Promise.all(Array.from({length:Math.min(3,rows.length)},work));
      if(index<rows.length || (batch.next && !open())){
        summary.unscanned=Math.max(due-scanned,rows.length-index);
        break;
      }
      if(!batch.next)break;
      batch=await this.store.reminderBatch(day,startTime,batch.next);
    }
    summary.checked=Math.max(summary.checked,scanned+summary.unscanned);
    summary.skipped+=summary.checked-scanned-summary.unscanned;
    return summary;
  }

  private async sendForParent(parent: ParentUser, day: string, clock: () => Date): Promise<'skipped' | 'mock' | 'failed' | 'sent'> {
    const setting = await this.store.getReminder(parent.id);
    if (!setting?.enabled || setting.lastSentDay === day) return 'skipped';
    const start = setting.reminderTime ?? '20:00';
    const now = shanghaiTime(clock());
    if (start > now || now >= '22:00' || day!==shanghaiDate(clock())) return 'skipped';
    if (!await this.store.countUnstudiedChildren(parent.id, day)) return 'skipped';
    // A simulation must never consume consent or the family's real delivery slot.
    if (this.sendMode(parent) !== 'wechat') return 'mock';
    if (!setting.accepted || day !== shanghaiDate(clock())) return 'skipped';
    // A credential request cannot have notified a family. Only reserve the
    // one daily delivery once credentials are ready and time is still valid.
    const accessToken=await this.getAccessToken();
    const check=clock(), deliveryTime=shanghaiTime(check);
    if(day!==shanghaiDate(check) || deliveryTime<start || deliveryTime>='22:00')return 'skipped';
    const receipt = await this.store.claimReminder(parent.id, day, setting.reminderTime, setting.version ?? 0);
    if (!receipt) return 'skipped';

    try {
      await this.sendWechatSubscribe(accessToken,parent.openid, '今天还有未完成的单词练习', '打开小程序，一起学几个词吧');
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
    token: ReminderToken, openid: string,
    title: string,
    tip: string,
  ) {
    if (openid.startsWith('dev_')) {
      throw new Error('开发 openid 无法发送真实订阅消息');
    }

    const templateId = process.env.WECHAT_SUBSCRIBE_TEMPLATE_ID!.trim();
    const response = await fetch(
      `https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=${encodeURIComponent(token.value)}`,
      {
        method: 'POST',
        redirect: 'error',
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
    };
    if (!response.ok || data.errcode !== 0) {
      if([40001,40014,42001].includes(data.errcode??0) && this.accessToken===token) {
        this.accessToken = undefined;
      }
      throw new Error('微信提醒未确认送达');
    }
  }

  private gettingToken?: Promise<ReminderToken>;
  private async getAccessToken(): Promise<ReminderToken> {
    if(!this.gettingToken)this.gettingToken=this.loadAccessToken().finally(()=>{this.gettingToken=undefined;});
    return this.gettingToken;
  }
  private async loadAccessToken(): Promise<ReminderToken> {
    if (this.accessToken && Date.now() < this.accessToken.expiresAt) {
      return this.accessToken;
    }

    const appId = process.env.WECHAT_APPID!.trim();
    const secret = process.env.WECHAT_SECRET!.trim();
    const response = await fetch(
      'https://api.weixin.qq.com/cgi-bin/token' +
        `?grant_type=client_credential&appid=${encodeURIComponent(appId)}` +
        `&secret=${encodeURIComponent(secret)}`,
      { redirect:'error', signal: AbortSignal.timeout(10_000) },
    );
    const data = (await response.json()) as {
      access_token?: string;
      expires_in?: number;
      errcode?: number;
    };
    if (!response.ok || !data || (data.errcode !== undefined && data.errcode !== 0) ||
        typeof data.access_token !== 'string' || !data.access_token.trim() ||
        (data.expires_in !== undefined && (!Number.isFinite(data.expires_in) || data.expires_in <= 0))) {
      throw new Error('微信提醒授权暂时无法确认');
    }
    this.accessToken = {
      value: data.access_token,
      expiresAt: Date.now() + Math.max(0, (data.expires_in ?? 7200) - 120) * 1000,
    };
    return this.accessToken;
  }

}
