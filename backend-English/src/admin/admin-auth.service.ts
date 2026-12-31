import {
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import {
  assertLoginAllowed,
  clearLoginFailures,
  recordLoginFailure,
} from './admin-rate-limit';
import { AdminRole, AdminTokenPayload, AdminUserRecord, isAdminRole } from './admin.types';
import { FamilyLoginLimit } from '../auth/family-login-limit';
import { hashPassword, isPublishedAdminPassword, verifyPassword } from './password';
import { adminAuthSecret } from '../common/env';

function matchesSignature(actual: string, expected: string): boolean {
  const left = Buffer.from(actual);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

@Injectable()
export class AdminAuthService {
  /** 优先独立密钥，未配置则回落到 AUTH_SECRET:admin，无硬编码默认值 */
  private readonly secret = adminAuthSecret();
  private readonly addressLimit = new FamilyLoginLimit();
  private readonly missingAccountHash = hashPassword(randomBytes(32).toString('hex'));

  constructor(private readonly prisma: PrismaService) {}

  async login(username: string, password: string, address: string) {
    this.addressLimit.take('admin:' + address, 45);
    const name = username.trim();
    try {
      assertLoginAllowed(name);
    } catch (e) {
      throw new HttpException(
        e instanceof Error ? e.message : '尝试过多，请稍后再试',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const user = await this.prisma.adminUser.findUnique({
      where: { username: name },
    });
    const published = process.env.NODE_ENV === 'production' && isPublishedAdminPassword(password);
    const valid = verifyPassword(password, user?.passwordHash ?? this.missingAccountHash);
    if (!user || !user.enabled || !isAdminRole(user.role) || published || !valid) {
      recordLoginFailure(name);
      throw new UnauthorizedException('账号或密码错误');
    }
    clearLoginFailures(name);
    return {
      token: this.sign(user.id, user.role, user.passwordHash, user.sessionRevision),
      user: this.toPublic(user),
    };
  }

  async verify(token: string) {
    const payload = this.readPayload(token);
    const user = await this.prisma.adminUser.findUnique({
      where: { id: payload.sub },
    });
    if (!user || !user.enabled || !isAdminRole(user.role) || user.role !== payload.role || (user.sessionRevision??0)!==(payload.sessionRevision??0) ||
        !matchesSignature(payload.credentialTag, this.credentialTag(user.id, user.passwordHash))) {
      throw new UnauthorizedException('登录已失效');
    }
    return this.toPublic(user);
  }

  private credentialTag(userId: string, passwordHash: string): string {
    const environment = process.env.NODE_ENV === 'production' ? 'production' : 'development';
    return createHmac('sha256', this.secret)
      .update(JSON.stringify(['admin-credential', environment, userId, passwordHash]))
      .digest('base64url');
  }

  async endSessions(actor:AdminUserRecord){
    await this.prisma.adminUser.update({where:{id:actor.id},data:{sessionRevision:{increment:1}}});
    return {ended:true};
  }

  private sign(userId: string, role: AdminRole, passwordHash: string, sessionRevision:number): string {
    const payload: AdminTokenPayload = {
      sub: userId,
      typ: 'admin',
      sessionRevision,
      role,
      credentialTag: this.credentialTag(userId, passwordHash),
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    };
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signature = createHmac('sha256', this.secret)
      .update(body)
      .digest('base64url');
    return `${body}.${signature}`;
  }

  private readPayload(token: string): AdminTokenPayload {
    const [body, signature, extra] = token.split('.');
    if (!body || !signature || extra !== undefined) throw new UnauthorizedException('请先登录');
    const expected = createHmac('sha256', this.secret)
      .update(body)
      .digest('base64url');
    if (!matchesSignature(signature, expected)) {
      throw new UnauthorizedException('请先登录');
    }
    let payload: AdminTokenPayload;
    try {
      payload = JSON.parse(Buffer.from(body, 'base64url').toString()) as AdminTokenPayload;
    } catch {
      throw new UnauthorizedException('登录已失效');
    }
    if (payload?.typ !== 'admin' || typeof payload.sub !== 'string' || !payload.sub ||
        typeof payload.credentialTag !== 'string' || !Number.isFinite(payload.exp) || payload.exp <= Date.now()) {
      throw new UnauthorizedException('登录已失效，请重新登录');
    }
    return payload;
  }

  toPublic(user: {
    id: string;
    username: string;
    role: string;
    enabled: boolean;
    createdAt: Date;
  }): AdminUserRecord {
    return {
      id: user.id,
      username: user.username,
      role: user.role as AdminRole,
      enabled: user.enabled,
      createdAt: user.createdAt.toISOString(),
    };
  }
}
