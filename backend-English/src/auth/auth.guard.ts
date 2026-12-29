import { CanActivate, ExecutionContext, Injectable, ForbiddenException } from '@nestjs/common';
import { ParentUser } from '../domain/types';
import { AuthService } from './auth.service';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{
      headers: { authorization?: string; 'x-learning-child'?: string; 'x-room-binding'?: string };
      user?: ParentUser; method?:string; path?:string;
    }>();
    const header = request.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const route = request.path || '';
    request.user = await this.authService.verify(token, request.headers['x-learning-child'],route.endsWith('/auth/guardian/erase'));
    if (request.method==='POST' && /\/(?:study|economy)\//.test(route) && request.user.deviceId &&
       await this.authService.cleanupPending(request.user)) {
      throw new ForbiddenException('档案正在清理，暂停学习与兑换，请家长先在隐私中心继续处理。');
    }
    if (request.user.deviceId && request.headers['x-room-binding'] === '1') {
      if (await this.authService.cleanupPending(request.user)) throw new ForbiddenException('小屋清理中，请家长先完成删除。');
      const response = context.switchToHttp().getResponse<{setHeader(name:string, value:string):void}>();
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('X-Room-Binding', this.authService.roomCheckProof(request.user.deviceId, request.user.currentChildId));
    }
    return true;
  }
}
