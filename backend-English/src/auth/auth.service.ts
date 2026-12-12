import {
  Injectable,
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
import { FamilyLoginDto, FamilyResetDto } from './dto/family-login.dto';
import { FamilyLoginLimit } from './family-login-limit';
import { ParentUser } from '../domain/types';
import { DataStore } from '../store/data.store';
import { authSecret } from '../common/env';

interface TokenPayload {
  sub: string;
  exp: number;
  revision?: number;
}

interface WechatSessionResponse {
  openid?: string;
  errcode?: number;
  errmsg?: string;
}

@Injectable()
export class AuthService {
  /** 密钥由启动校验 validateEnv 保证存在，不再有硬编码兜底 */
  private readonly secret = authSecret();

  private readonly familyLimit = new FamilyLoginLimit();
  private readonly unknownPassword = hashPassword(randomBytes(48).toString("hex"));

  constructor(private readonly store: DataStore, private readonly prisma: PrismaService) {}

  get browserEnabled() {
    return process.env.NODE_ENV !== 'production' &&
      (!process.env.WECHAT_APPID || !process.env.WECHAT_SECRET || process.env.WECHAT_DEV_LOGIN === '1');
  }

  async familyLogin(dto: FamilyLoginDto, address: string) {
    const username = dto.username.toLowerCase();
    this.familyLimit.take('ip:' + address, 45);
    this.familyLimit.take('name:' + username, 12);
    const credential = await this.prisma.familyCredential.findUnique({ where: { username }, include: { parent: true } });
    const valid = verifyPassword(dto.password, credential?.secret ?? this.unknownPassword);
    if (!credential || !valid) throw new UnauthorizedException('家庭账号或密码不正确');
    return this.familySession(credential.parent);
  }

  async createFamily(dto: FamilyLoginDto, address: string, parent?: ParentUser) {
    this.familyLimit.take('create:' + address, 12);
    const username = dto.username.toLowerCase();
    const secret = hashPassword(dto.password);
    try {
      if (parent?.openid.startsWith('browser_')) {
        // Only a successful trial conversion retires the old anonymous sessions.
        const bound = await this.prisma.$transaction(async (db) => {
          await db.familyCredential.create({ data: { username, secret, parentId: parent.id } });
          return db.parent.update({
            where: { id: parent.id },
            data: { authRevision: { increment: 1 } },
          });
        });
        return this.familySession(bound);
      }
      const credential = await this.prisma.familyCredential.create({
        data: parent
          ? { username, secret, parentId: parent.id }
          : { username, secret, parent: { create: { id: randomUUID(), openid: 'family_' + randomUUID(), nickname: '学习家长' } } },
        include: { parent: true },
      });
      return this.familySession(credential.parent);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('此家庭已绑定账号，或所选账号已被使用');
      }
      throw error;
    }
  }

  async confirmFamilyPassword(parent: ParentUser, dto: FamilyLoginDto, address: string) {
    const username = dto.username.toLowerCase();
    this.familyLimit.take('guardian:' + address, 18);
    const credential = await this.prisma.familyCredential.findUnique({ where: { username } });
    const valid = verifyPassword(dto.password, credential?.secret ?? this.unknownPassword);
    if (!valid || !credential || credential.parentId !== parent.id) throw new ForbiddenException('请核对当前家庭账号和密码');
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

  async resetFamily(dto: FamilyResetDto, address: string) {
    const username = dto.username.toLowerCase();
    this.familyLimit.take('reset-ip:' + address, 24);
    this.familyLimit.take('reset-name:' + username, 10);
    const secret = hashPassword(dto.password);
    const recoveryDigest = createHash('sha256').update(dto.recoveryCode.toLowerCase()).digest('hex');
    return this.prisma.$transaction(async (db) => {
      const consumed = await db.familyCredential.updateMany({
        where: { username, recoveryDigest },
        data: { secret, recoveryDigest: null },
      });
      if (!consumed.count) throw new UnauthorizedException('家庭账号或恢复码不正确');
      const family = await db.familyCredential.findUniqueOrThrow({ where: { username } });
      const parent = await db.parent.update({
        where: { id: family.parentId },
        data: { authRevision: { increment: 1 } },
      });
      return this.familySession(parent);
    });
  }

  private familySession(parent: { id: string; nickname: string; currentChildId: string | null; authRevision: number }) {
    return { token: this.sign(parent.id, parent.authRevision), mode: 'family', user: this.toPublicUser(parent) };
  }

  async loginByWechatCode(code: string) {
    const { openid, mode } = await this.resolveOpenid(code);
    return this.session(await this.store.getOrCreateParent(openid), mode);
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

  async verify(token: string, selectedChild?: string): Promise<ParentUser> {
    const payload = this.readToken(token);
    const parent = await this.store.findParent(payload.sub);
    if (!parent || parent.authRevision !== (payload.revision ?? 0)) {
      throw new UnauthorizedException('登录已失效，请重新登录');
    }
    if (selectedChild !== undefined) {
      if (!/^[a-zA-Z0-9_-]{1,160}$/.test(selectedChild)) throw new NotFoundException('找不到这个孩子档案');
      const child = await this.store.findChild(selectedChild);
      if (!child || child.parentId !== parent.id) throw new NotFoundException('找不到这个孩子档案');
      return { ...parent, currentChildId: child.id };
    }
    return parent;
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
      const response = await fetch(url);
      data = (await response.json()) as WechatSessionResponse;
    } catch {
      throw new ServiceUnavailableException('微信登录暂时不可用');
    }

    if (!data.openid) {
      throw new UnauthorizedException(
        data.errmsg || '微信登录失败，请重试',
      );
    }

    return { openid: data.openid, mode: 'wechat' };
  }

  private sign(userId: string, revision: number): string {
    const payload: TokenPayload = {
      sub: userId,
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

    const payload = JSON.parse(
      Buffer.from(body, 'base64url').toString(),
    ) as TokenPayload;
    if (!payload.sub || payload.exp < Date.now()) {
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
