import {
  Injectable, BadRequestException,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, createHmac, randomBytes, timingSafeEqual, randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { hashPassword, verifyPassword } from '../admin/password';
import { PrismaService } from '../prisma/prisma.service';
import { CONSENT_VERSION, FamilyLoginDto, FamilyResetDto, RevokeOtherDevicesDto } from './dto/family-login.dto';
import { FamilyLoginLimit } from './family-login-limit';
import { ParentUser } from '../domain/types';
import { DataStore } from '../store/data.store';
import { authSecret } from '../common/env';

interface TokenPayload {
  typ?: 'learning';
  sub: string;
  exp: number;
  revision?: number;
  sid?: string;
}

interface WechatSessionResponse {
  openid?: string;
  errcode?: number;
}

@Injectable()
export class AuthService {
  /** 密钥由启动校验 validateEnv 保证存在，不再有硬编码兜底 */
  private readonly secret = authSecret();

  private readonly familyLimit = new FamilyLoginLimit();
  private readonly unknownPassword = hashPassword(randomBytes(48).toString("hex"));

  constructor(private readonly store: DataStore, private readonly prisma: PrismaService) {}

  // A room can ask whether this login is still active. This value is never
  // accepted as a learning token and cannot be used to read a child's data.
  roomCheckProof(id: string, childId?: string | null) {
    // Keep the existing device proof format and never send the child's ID
    // to room storage. The signed scope distinguishes siblings on one device.
    const scope = childId ? 'room-status/v2/' + id + '/' + childId : 'room-status/v1/' + id;
    return id + '.' + createHmac('sha256', this.secret).update(scope).digest('hex');
  }

  async checkRoomLogin(header = '') {
    const denied = () => new UnauthorizedException('这次家庭登录已失效，请重新登录。');
    const match = /^RoomCheck ([0-9a-f-]{36})\.([0-9a-f]{64})$/.exec(header);
    if (!match) throw denied();
    const device = await this.prisma.familyDevice.findUnique({
      where: { id: match[1] },
      select: { revokedAt: true, expiresAt: true, revision: true, parent: { select: {
        authRevision: true,
        children: { select: { id: true } },
        familyLogin: { select: { consentVersion: true, consentedAt: true, erasureScope: true } },
      } } },
    });
    // A room that was already open has no learning bearer to recheck. Its
    // device proof must stop working when the family is being erased too.
    const consent = device?.parent.familyLogin;
    if (!device || device.revokedAt || device.expiresAt.getTime() <= Date.now() ||
        device.parent.authRevision !== device.revision ||
        consent?.consentVersion !== CONSENT_VERSION || !consent.consentedAt ||
        consent.erasureScope === 'family') throw denied();
    const received = Buffer.from(header.slice(10));
    const matches = (childId?: string) =>
      timingSafeEqual(received, Buffer.from(this.roomCheckProof(match[1], childId)));
    // Pre-upgrade device-only proofs cannot identify a sibling during a
    // removal. Require a fresh room entry then, without ending the family login.
    const active = device.parent.children.some(child =>
      consent.erasureScope !== 'child:' + child.id && matches(child.id));
    if (!active && (consent.erasureScope || !matches())) throw denied();
    return { active: true };
  }

  get browserEnabled() {
    return process.env.NODE_ENV !== 'production' &&
      (!process.env.WECHAT_APPID || !process.env.WECHAT_SECRET || process.env.WECHAT_DEV_LOGIN === '1');
  }

  async familyLogin(dto: FamilyLoginDto, address: string, agent = '') {
    const username = dto.username.toLowerCase();
    this.familyLimit.take('ip:' + address, 45);
    this.familyLimit.take('name:' + username, 12);
    const credential = await this.prisma.familyCredential.findUnique({ where: { username }, include: { parent: true } });
    const valid = verifyPassword(dto.password, credential?.secret ?? this.unknownPassword);
    if (!credential || !valid) throw new UnauthorizedException('家庭账号或密码不正确');
    if (credential.consentVersion !== CONSENT_VERSION || !credential.consentedAt) {
      const accepted = await this.prisma.familyCredential.updateMany({
        where: { username, parentId: credential.parentId, secret: credential.secret }, data: this.consent(dto),
      });
      if (!accepted.count) throw new ConflictException('账号已更新，请重新登录');
    }
    return this.familySession(credential.parent, agent);
  }

  private consent(dto: FamilyLoginDto) {
    if (dto.guardianConsent !== CONSENT_VERSION) {
      throw new ForbiddenException('请监护人阅读并同意儿童个人信息保护规则。');
    }
    return { consentVersion: CONSENT_VERSION, consentedAt: new Date() };
  }

  async createFamily(dto: FamilyLoginDto, address: string, parent?: ParentUser, agent = '') {
    this.familyLimit.take('create:' + address, 12);
    const consent = this.consent(dto);
    const username = dto.username.toLowerCase();
    const secret = hashPassword(dto.password);
    try {
      if (parent) {
        // Only a successful trial conversion retires the old anonymous sessions.
        const bound = await this.prisma.$transaction(async (db) => {
          await db.familyCredential.create({ data: { username, secret, parentId: parent.id, ...consent } });
          return db.parent.update({
            where: { id: parent.id },
            data: { authRevision: { increment: 1 } },
          });
        });
        return this.familySession(bound, agent);
      }
      const credential = await this.prisma.familyCredential.create({
        data: { username, secret, ...consent, parent: { create: { id: randomUUID(), openid: 'family_' + randomUUID(), nickname: '学习家长' } } },
        include: { parent: true },
      });
      return this.familySession(credential.parent, agent);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('此家庭已绑定账号，或所选账号已被使用');
      }
      throw error;
    }
  }

  async verifyFamilyCredentials(parent: ParentUser, dto: FamilyLoginDto, address: string) {
    const username = dto.username.toLowerCase();
    this.familyLimit.take('guardian:' + address, 18);
    const credential = await this.prisma.familyCredential.findUnique({ where: { username } });
    const valid = verifyPassword(dto.password, credential?.secret ?? this.unknownPassword);
    if (!valid || !credential || credential.parentId !== parent.id) throw new ForbiddenException('请核对当前家庭账号和密码');
  }

  async confirmFamilyPassword(parent: ParentUser, dto: FamilyLoginDto, address: string) {
    await this.verifyFamilyCredentials(parent,dto,address);
    if (!parent.currentChildId) throw new NotFoundException('请先选择孩子档案');
    return { childId: parent.currentChildId };
  }

  async issueRecoveryCode(parent: ParentUser, dto: FamilyLoginDto, address: string) {
    const username = dto.username.toLowerCase();
    this.familyLimit.take('recovery:' + address, 12);
    const credential = await this.prisma.familyCredential.findUnique({ where: { username } });
    const valid = verifyPassword(dto.password, credential?.secret ?? this.unknownPassword);
    if (!valid || !credential || credential.parentId !== parent.id) throw new ForbiddenException('请核对当前家庭账号和密码');
    const recoveryCode = randomBytes(16).toString('hex');
    const changed = await this.prisma.familyCredential.updateMany({
      where: { username, parentId: parent.id, secret: credential.secret, parent: { authRevision: parent.authRevision } },
      data: { recoveryDigest: createHash('sha256').update(recoveryCode).digest('hex') },
    });
    if (!changed.count) throw new ConflictException('账号已更新，请重新登录');
    return { recoveryCode };
  }

  async resetFamily(dto: FamilyResetDto, address: string, agent = '') {
    const username = dto.username.toLowerCase();
    this.familyLimit.take('reset-ip:' + address, 24);
    this.familyLimit.take('reset-name:' + username, 10);
    const secret = hashPassword(dto.password);
    const recoveryDigest = createHash('sha256').update(dto.recoveryCode.toLowerCase()).digest('hex');
    return this.prisma.$transaction(async (db) => {
      // Do not consume a one-time recovery code before an older family has
      // confirmed the current notice. Password, consent and reset are atomic.
      const current = await db.familyCredential.findFirst({where:{username,recoveryDigest}});
      if (!current) throw new UnauthorizedException('家庭账号或恢复码不正确');
      const consent = current.consentVersion===CONSENT_VERSION && current.consentedAt ? {} : this.consent(dto);
      const consumed = await db.familyCredential.updateMany({
        where: { username, recoveryDigest },
        data: { secret, recoveryDigest: null, ...consent },
      });
      if (!consumed.count) throw new UnauthorizedException('家庭账号或恢复码不正确');
      const family = await db.familyCredential.findUniqueOrThrow({ where: { username } });
      const parent = await db.parent.update({
        where: { id: family.parentId },
        data: { authRevision: { increment: 1 } },
      });
      return this.familySession(parent, agent, db);
    });
  }

  private async familySession(
    parent: { id: string; nickname: string; currentChildId: string | null; authRevision: number },
    agent: string, db: Prisma.TransactionClient = this.prisma,
  ) {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 30 * 86400000);
    const sid = randomUUID();
    // Keep a coarse, readable category. No raw user agent, hardware ID or IP is retained.
    const name = /Android/i.test(agent) ? '安卓手机或平板' : /iPad/i.test(agent) ? 'iPad' :
      /iPhone|iPod/i.test(agent) ? 'iPhone' : /Windows NT/i.test(agent) ? 'Windows 电脑' :
      /Macintosh/i.test(agent) ? 'Mac 电脑或 iPad' : '其他设备';
    await db.familyDevice.deleteMany({ where: { parentId:parent.id, OR:[
      { expiresAt:{ lte:now } }, { revision:{ lt:parent.authRevision } }, { revokedAt:{ not:null } },
    ] } });
    await db.familyDevice.create({data:{id:sid, parentId:parent.id, revision:parent.authRevision, name, expiresAt}});
    return { token: this.sign(parent.id, parent.authRevision, sid), mode: 'family', user: this.toPublicUser(parent) };
  }

  // Bind a confirmation to the exact other sessions displayed at that time.
  // A login added while a dialog was open must never be revoked by a replay.
  private selection(current: string, sessions: { id: string }[]) {
    const others = sessions.map(row => row.id).filter(id => id !== current).sort();
    return createHash('sha256').update(JSON.stringify([current, ...others])).digest('hex');
  }

  async devices(parent: ParentUser, cursor?:string):Promise<{total?:number;selection?:string;nextCursor?:string;items:{id:string;name:string;current:boolean;alias?:string|null;createdAt:Date;lastSeenAt:Date}[]}> {
    if (!parent.deviceId) return { items:[] };
    const where={parentId:parent.id, revision:parent.authRevision, revokedAt:null, expiresAt:{gt:new Date()}};
    const select={id:true,name:true,alias:true,createdAt:true,lastSeenAt:true};
    if(cursor && (typeof cursor!=='string' || !await this.prisma.familyDevice.findFirst({where:{...where,id:cursor},select:{id:true}})))
      throw new ConflictException('设备列表已变化，请重新读取。');
    const [ids,current,others]=await this.prisma.$transaction([
      this.prisma.familyDevice.findMany({where,select:{id:true}}),
      this.prisma.familyDevice.findFirst({where:{...where,id:parent.deviceId},select}),
      this.prisma.familyDevice.findMany({
        where:{...where,NOT:{id:parent.deviceId}},orderBy:[{createdAt:'desc'},{id:'asc'}],
        take:50,...(cursor?{cursor:{id:cursor},skip:1}:{}), select
      }),
    ]);
    if(!current)throw new UnauthorizedException('该设备已退出，请重新登录。');
    if(cursor && !ids.some(row=>row.id===cursor))throw new ConflictException('设备列表已变化，请重新读取。');
    const list=!cursor?[current,...others.slice(0,49)]:others.slice(0,49);
    return {total:ids.length, selection:this.selection(parent.deviceId,ids), nextCursor:others.length>49?others[48].id:undefined,
      items:list.map(d=>({...d,current:d.id===parent.deviceId}))};
  }

  async alias(parent:ParentUser,id:string,value:unknown){
    if(!parent.deviceId)throw new ForbiddenException('请先登录家庭账号。');
    if(typeof value!=='string'||value.trim().length>16||
      /[<>\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(value)||
      (value.trim()&&!/[^\s\p{Cf}\p{M}\u2800\u3164\uffa0]/u.test(value))) {
      throw new BadRequestException('请用不超过 16 字的可见设备别称，留空可移除。');
    }
    const changed=await this.prisma.familyDevice.updateMany({where:{id,parentId:parent.id,revision:parent.authRevision,revokedAt:null,expiresAt:{gt:new Date()}},data:{alias:value.trim()||null}});
    if(!changed.count)throw new NotFoundException('该次登录已失效，请刷新。');
    return {alias:value.trim()};
  }

  async revokeDevice(parent: ParentUser, id: string, dto: FamilyLoginDto, address: string) {
    if (!parent.deviceId || parent.deviceId === id) throw new ForbiddenException('请从当前设备直接退出登录。');
    await this.verifyFamilyCredentials(parent, dto, address);
    const result = await this.prisma.familyDevice.updateMany({
      where:{ id, parentId:parent.id, revision:parent.authRevision, revokedAt:null },
      data:{revokedAt:new Date()},
    });
    if(!result.count){
      const known=await this.prisma.familyDevice.findFirst({where:{id,parentId:parent.id},select:{id:true}});
      if(!known)throw new NotFoundException('这台设备已退出或不存在。');
      return {revoked:true,alreadyInactive:true};
    }
    return { revoked:true };
  }

  async revokeOthers(parent: ParentUser, dto: RevokeOtherDevicesDto, address: string) {
    const deviceId = parent.deviceId;
    if (!deviceId) throw new ForbiddenException('请先登录家庭账号。');
    await this.verifyFamilyCredentials(parent, dto, address);
    return this.prisma.$transaction(async db => {
      const now = new Date();
      const where = { parentId:parent.id, revision:parent.authRevision, revokedAt:null, expiresAt:{gt:now} };
      const sessions = await db.familyDevice.findMany({where,select:{id:true}});
      if (!sessions.some(row=>row.id===deviceId)) throw new UnauthorizedException('该设备已退出，请重新登录。');
      if (sessions.length === 1) return {revoked:0};
      if (this.selection(deviceId, sessions)!==dto.selection) {
        throw new ConflictException('登录记录已变化，请重新核对其他登录。');
      }
      const result = await db.familyDevice.updateMany({
        where:{...where,NOT:{id:deviceId}},
        data:{revokedAt:now},
      });
      return {revoked:result.count};
    });
  }

  async cleanupPending(parent:ParentUser) {
    const pending = await this.prisma.familyCredential.findUnique({
      where:{parentId:parent.id},select:{erasureScope:true},
    });
    return pending?.erasureScope === 'family' || pending?.erasureScope === 'child:' + parent.currentChildId;
  }

  async signOut(parent: ParentUser) {
    if (parent.deviceId) await this.prisma.familyDevice.updateMany({
      where:{ id:parent.deviceId, parentId:parent.id, revokedAt:null },data:{revokedAt:new Date()},
    });
    return { ok:true };
  }

  async loginByWechatCode(code: string) {
    const { openid, mode } = await this.resolveOpenid(code);
    const parent = await this.store.getOrCreateParent(openid);
    if (await this.prisma.familyCredential.findUnique({ where:{parentId:parent.id} })) {
      throw new ForbiddenException('已绑定家庭，请改用家庭账号登录。');
    }
    const receipt = { version:CONSENT_VERSION, acceptedAt:new Date() };
    await this.prisma.wechatConsent.upsert({where:{parentId:parent.id},create:{parentId:parent.id,...receipt},update:{}});
    await this.prisma.wechatConsent.updateMany({where:{parentId:parent.id,version:{not:CONSENT_VERSION}},data:receipt});
    return this.session(parent, mode);
  }

  async loginFromBrowser(previousKey?: string) {
    if (!this.browserEnabled) {
      throw new ServiceUnavailableException('本机体验未开启，请从微信小程序登录');
    }
    const deviceKey = previousKey ?? randomBytes(32).toString('hex');
    const openid = 'browser_' + createHash('sha256').update(deviceKey).digest('hex');
    // Read the revision first. If binding races this login, a pre-bind revision is no longer valid.
    const parent = await this.store.getOrCreateParent(openid);
    const bound = await this.prisma.familyCredential.findUnique({
      where: { parentId: parent.id },
      select: { parentId: true },
    });
    if (bound) throw new ForbiddenException('此体验档案已绑定家庭账号，请使用家庭账号和密码登录。');
    return { ...this.session(parent, 'dev'), deviceKey };
  }

  private session(parent: ParentUser, mode: string) {
    return {
      token: this.sign(parent.id, parent.authRevision),
      mode,
      user: this.toPublicUser(parent),
    };
  }

  async verify(token: string, selectedChild?: string, deletionRetry = false): Promise<ParentUser> {
    const payload = this.readToken(token);
    const parent = await this.store.findParent(payload.sub);
    if (!parent || parent.authRevision !== (payload.revision ?? 0)) {
      throw new UnauthorizedException('登录已失效，请重新登录');
    }
    // A deployment can retain the same database and signing secret. A previous
    // trial bearer must not survive a move to production. A trial converted to
    // a family has its own device login, even if its original openid remains.
    if (process.env.NODE_ENV === 'production' && !payload.sid && /^(browser_|dev_)/.test(parent.openid)) {
      throw new UnauthorizedException('本机体验已结束，请重新登录。');
    }
    if (payload.sid) {
      const now = new Date();
      const device = await this.prisma.familyDevice.findFirst({
        where:{id:payload.sid, parentId:parent.id, revision:parent.authRevision, revokedAt:null, expiresAt:{gt:now}},
        select:{lastSeenAt:true},
      });
      if (!device) throw new UnauthorizedException('该设备已退出，请重新登录。');
      if (now.getTime()-device.lastSeenAt.getTime()>300000) {
        await this.prisma.familyDevice.updateMany({where:{id:payload.sid,revokedAt:null},data:{lastSeenAt:now}});
      }
    }
    if (!payload.sid && !parent.openid.startsWith('browser_') &&
        !(await this.prisma.wechatConsent.findFirst({where:{parentId:parent.id,version:CONSENT_VERSION}}))) {
      throw new UnauthorizedException('请重新登录，由监护人确认儿童个人信息保护规则。');
    }
    if (payload.sid) {
      const consent = await this.prisma.familyCredential.findUnique({
        where:{parentId:parent.id},select:{ consentVersion:true, consentedAt:true },
      });
      if (consent?.consentVersion !== CONSENT_VERSION || !consent.consentedAt) {
        throw new UnauthorizedException('请重新登录，由监护人确认儿童个人信息保护规则。');
      }
    }
    const loggedIn = payload.sid ? { ...parent, deviceId:payload.sid } : parent;
    if (selectedChild !== undefined) {
      if (!/^[a-zA-Z0-9_-]{1,160}$/.test(selectedChild)) throw new NotFoundException('找不到这个孩子档案');
      const child = await this.store.findChild(selectedChild);
      if (!child && deletionRetry && payload.sid && await this.prisma.childRemoval.findFirst({where:{id:selectedChild,parentId:parent.id}}))
        return {...loggedIn,currentChildId:selectedChild};
      if (!child || child.parentId !== parent.id) throw new NotFoundException('找不到这个孩子档案');
      return { ...loggedIn, currentChildId: child.id };
    }
    return loggedIn;
  }

  private async resolveOpenid(
    code: string,
  ): Promise<{ openid: string; mode: 'wechat' | 'dev' }> {
    const appId = process.env.WECHAT_APPID?.trim();
    const secret = process.env.WECHAT_SECRET?.trim();
    const forceDev = process.env.NODE_ENV !== 'production' &&
      (process.env.WECHAT_DEV_LOGIN === '1' || !appId || !secret);

    if (forceDev) {
      return { openid: `dev_${code}`, mode: 'dev' };
    }
    if (!appId || !secret) {
      throw new ServiceUnavailableException('微信登录尚未配置');
    }

    const url =
      'https://api.weixin.qq.com/sns/jscode2session' +
      `?appid=${encodeURIComponent(appId)}` +
      `&secret=${encodeURIComponent(secret)}` +
      `&js_code=${encodeURIComponent(code)}` +
      '&grant_type=authorization_code';

    let data: WechatSessionResponse;
    try {
      const response = await fetch(url,{redirect:'error',signal:AbortSignal.timeout(10_000)});
      if (!response.ok) throw new Error();
      data = (await response.json()) as WechatSessionResponse;
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    } catch {
      throw new ServiceUnavailableException('微信登录暂时不可用');
    }

    // Provider diagnostics may contain identifiers. They do not belong in
    // a family response, even if the provider also returned an openid.
    if ((data.errcode !== undefined && data.errcode !== 0) ||
        typeof data.openid !== 'string' || !data.openid.trim() || data.openid !== data.openid.trim()) {
      throw new UnauthorizedException('微信登录失败，请重新打开小程序再试。');
    }

    return { openid: data.openid, mode: 'wechat' };
  }

  private sign(userId: string, revision: number, sid?: string): string {
    const payload: TokenPayload = {
      typ: 'learning', sub: userId, sid,
      revision,
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
    };
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signature = createHmac('sha256', this.secret)
      .update(body)
      .digest('base64url');
    return `${body}.${signature}`;
  }

  private readToken(token: string): TokenPayload {
    const [body, signature, extra] = token.split('.');
    if (!body || !signature || extra !== undefined) {
      throw new UnauthorizedException('请先登录');
    }

    const expected = createHmac('sha256', this.secret)
      .update(body)
      .digest('base64url');
    const left = Buffer.from(signature);
    const right = Buffer.from(expected);
    if (left.length !== right.length || !timingSafeEqual(left, right)) {
      throw new UnauthorizedException('请先登录');
    }

    let payload: TokenPayload;
    try {
      payload = JSON.parse(Buffer.from(body, 'base64url').toString()) as TokenPayload;
    } catch { throw new UnauthorizedException('登录已失效，请重新登录'); }
    // Older family and developer sessions predate the explicit type.
    if (!payload || typeof payload.sub !== 'string' || !payload.sub ||
        (payload.typ !== undefined && payload.typ !== 'learning') ||
        'role' in payload || 'credentialTag' in payload ||
        (payload.revision !== undefined && (!Number.isSafeInteger(payload.revision) || payload.revision < 0)) ||
        (payload.sid !== undefined && (typeof payload.sid !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.sid))) ||
        !Number.isSafeInteger(payload.exp) || payload.exp <= Date.now()) {
      throw new UnauthorizedException('登录已过期');
    }
    return payload;
  }

  private toPublicUser(parent: Pick<ParentUser, "id" | "nickname"> & { currentChildId?: string | null }) {
    return {
      id: parent.id,
      nickname: parent.nickname,
      currentChildId: parent.currentChildId,
    };
  }
}
