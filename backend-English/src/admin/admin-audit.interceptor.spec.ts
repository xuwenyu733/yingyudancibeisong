import { ExecutionContext, Logger } from '@nestjs/common';
import { firstValueFrom, of } from 'rxjs';
import { AdminAuditInterceptor } from './admin-audit.interceptor';
import { PrismaService } from '../prisma/prisma.service';

describe('administrator audit recovery', () => {
  afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

  it('retries only the redacted record using its original id after an uncertain write', async () => {
    jest.useFakeTimers();
    const warning = jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    const upsert = jest.fn().mockRejectedValueOnce(new Error('unconfirmed write')).mockResolvedValue({});
    const interceptor = new AdminAuditInterceptor({ adminAuditLog: { upsert } } as unknown as PrismaService);
    const handle = jest.fn(() => of({ applied: true }));
    const req = { method: 'POST', url: '/api/admin/words/import/publish', body: {
      password: 'synthetic-secret', rows: 'synthetic-content', reason: 'synthetic-detail',
    } };
    const ctx = { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
    expect(await firstValueFrom(interceptor.intercept(ctx, { handle }))).toEqual({ applied: true });
    await jest.advanceTimersByTimeAsync(1000);
    expect(handle).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(upsert.mock.calls[0]).toEqual(upsert.mock.calls[1]);
    expect(warning).toHaveBeenCalledTimes(1);
    expect(JSON.stringify([upsert.mock.calls,warning.mock.calls])).not.toContain('synthetic-');
  });
});
