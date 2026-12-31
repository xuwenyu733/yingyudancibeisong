import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
  OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { catchError, concatMap, defer, Observable, throwError } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import { auditRoute, auditDetail } from './audit-view';
import type { AdminUserRecord } from './admin.types';

type Input = {
  method: string;
  url: string;
  originalUrl?: string;
  route?: { path?: string };
  params?: Record<string, string>;
  body?: Record<string, unknown>;
  ip?: string;
  admin?: AdminUserRecord;
};
function compactDetail(req: Input, outcome: string, result?: unknown) {
  const row: Record<string, string | number | boolean> = { outcome };
  const output = (result && typeof result === 'object' ? result : {}) as Record<string, unknown>;
  const body = req.body || {};
  const params = req.params ?? {};
  const id = params.childId ?? params.id ?? params.ticket ?? params.unitId ??
    body.childId ?? body.ticket ?? body.id ?? body.unitId;
  if (typeof id === 'string') row.target = '…' + id.slice(-6);
  for (const key of [
    'mode',
    'enabled',
    'amount',
    'reward',
    'price',
    'active',
    'role',
    'grade',
    'revision',
    'count',
    'updated',
  ]) {
    const v = output[key] ?? body[key];
    if (typeof v === 'boolean' || typeof v === 'number') row[key] = v;
    else if (
      typeof v === 'string' &&
      ['edit', 'create', 'SUPER_ADMIN', 'ADMIN', 'EDITOR', 'SUPPORT'].includes(v)
    )
      row[key] = v;
  }
  return JSON.stringify(row);
}
const actionFor = (method: string, path: string) => {
  const reading = method === 'GET' || path.endsWith('/lookup');
  if (path.endsWith('/audits/lookup')) return '查阅审计';
  if (path.includes('/wallets/')) return reading || path.endsWith('/manual') ? '查阅人工加分' : '调积分';
  if (path.includes('/privacy-reviews')) return reading ? '查阅核对申请' : '处理核对申请';
  if (path.includes('/admins')) return method === 'POST' ? '创建管理员' : '更新管理员';
  if (path.includes('/end-sessions')) return '退出全部设备';
  if (path.includes('/words/import/preview')) return '预览词表';
  if (path.includes('/words/import/publish')) return '发布词表';
  if (path.includes('/words/import/rollback')) return '撤销词表';
  if (path.includes('/catalog-snapshot')) return '导出教材快照';
  const kind = [
    ['/parents', '家长'],
    ['/children', '孩子'],
    ['/orders', '历史订单'],
    ['/shop', '商品'],
    ['/tasks', '任务'],
    ['/textbooks', '教材'],
    ['/units', '单元'],
    ['/words', '单词'],
  ].find(([k]) => path.includes(k));
  return (reading ? '查阅' : method === 'DELETE' ? '删除' : '维护') + (kind?.[1] || '管理资料');
};
type EventRow = {
  id: string;
  adminId: string | null;
  username: string;
  role: string;
  method: string;
  path: string;
  action: string;
  detail: string;
  ip: string;
  createdAt: Date;
};
@Injectable()
export class AdminAuditInterceptor implements NestInterceptor, OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}
  private draining = false;
  async onModuleInit() {
    await this.reconcile();
  }
  async reconcile() {
    if (this.draining || !this.prisma.adminAuditQueue) return;
    this.draining = true;
    try {
      // Advance by primary key so a damaged record never blocks later batches.
      let last = '';
      while (true) {
        const items = await this.prisma.adminAuditQueue.findMany({
          where: { id: { gt: last } },
          take: 100,
          orderBy: { id: 'asc' },
        });
        if (!items.length) break;
        for (const item of items) {
          last = item.id;
          try {
            const data = JSON.parse(item.data) as EventRow;
            if (data.id !== item.id) throw Error();
            await this.persist({ ...data, createdAt: new Date(data.createdAt) });
          } catch {
            Logger.warn({ event: 'invalid_pending_audit', id: item.id }, 'AdminAudit');
          }
        }
        if (items.length < 100) break;
      }
    } catch {
      Logger.warn('仍有待补记的审计记录', 'AdminAudit');
    } finally {
      this.draining = false;
    }
  }
  intercept(context: ExecutionContext, next: CallHandler<unknown>): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Input>();
    const method = (req.method || 'GET').toUpperCase();
    const path = (req.originalUrl || req.url || '').split('?')[0];
    const sensitive = /\/(?:parents|children|orders|privacy-reviews|wallets|catalog-snapshot)(?:\/|$)/.test(
      path,
    );
    if (
      ['HEAD', 'OPTIONS'].includes(method) ||
      path.includes('/auth/login') ||
      (method === 'GET' && !sensitive)
    )
      return next.handle();
    if (method === 'GET' && path.endsWith('/dashboard')) return next.handle();
    return next.handle().pipe(
      catchError((error: unknown) =>
        defer(async () => {
          const status = (error as { getStatus?: () => number })?.getStatus?.() ?? 500;
          await this.record(req, '拒绝 ' + status);
          return error;
        }).pipe(concatMap((reason) => throwError(() => reason))),
      ),
      concatMap(async (value) => {
        await this.record(req, '成功', value);
        return value;
      }),
    );
  }
  async record(req: Input, outcome: string, result?: unknown) {
    const method = (req.method || 'GET').toUpperCase();
    const path = (req.originalUrl || req.url || '').split('?')[0];
    const data: EventRow = {
      id: randomUUID(),
      adminId: req.admin?.id ?? null,
      username: req.admin?.username ?? 'unknown',
      role: req.admin?.role ?? '',
      method,
      path: auditRoute(req.route?.path || path),
      action: actionFor(method, path),
      detail: auditDetail(compactDetail(req, outcome, result)),
      ip: process.env.ADMIN_AUDIT_RECORD_IP === '1' ? (req.ip || '').slice(0, 64) : '',
      createdAt: new Date(),
    };
    try {
      if (this.prisma.adminAuditQueue)
        await this.prisma.adminAuditQueue.create({ data: { id: data.id, data: JSON.stringify(data) } });
    } catch {
      Logger.warn({ event: 'audit_queue_failed', id: data.id }, 'AdminAudit');
    }
    // The durable queue only replays audit entries. Business operations are never replayed.
    if (this.prisma.adminAuditQueue) await this.persist(data);
    else void this.persist(data);
  }
  private async persist(data: EventRow) {
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        await this.prisma.adminAuditLog.upsert({ where: { id: data.id }, create: data, update: {} });
        if (this.prisma.adminAuditQueue)
          await this.prisma.adminAuditQueue.deleteMany({ where: { id: data.id } });
        return;
      } catch {
        Logger.warn({ event: 'audit_write_failed', id: data.id, attempt }, 'AdminAudit');
        if (attempt < 4) await new Promise((resolve) => setTimeout(resolve, attempt * 150));
      }
    }
    Logger.error({ event: 'audit_reconciliation_required', id: data.id, action: data.action }, 'AdminAudit');
  }
}
