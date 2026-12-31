import { AdminService } from './admin.service';
import type { PrismaService } from '../prisma/prisma.service';

describe('administrative audit list privacy', () => {
  const prior = process.env.ADMIN_IP_RETENTION_DAYS;
  afterEach(() => {
    if (prior === undefined) delete process.env.ADMIN_IP_RETENTION_DAYS;
    else process.env.ADMIN_IP_RETENTION_DAYS = prior;
  });
  it('only projects safe audit details and respects address retention before cleanup', async () => {
    process.env.ADMIN_IP_RETENTION_DAYS = '3';
    const now = Date.now();
    const sample = {
      id: 'row',
      username: 'operator',
      role: 'SUPPORT',
      method: 'GET',
      ip: '192.0.2.80',
      action: '查阅人工加分',
      path: '/api/admin/wallets/private-child/manual?q=private-input',
      detail: JSON.stringify({
        outcome: '成功',
        amount: 7,
        target: '…abc123',
        child: 'private-child',
        price: 'private-text',
      }),
    };
    const records = [
      { ...sample, createdAt: new Date(now - 4 * 86400000) },
      {
        ...sample,
        id: 'new',
        createdAt: new Date(now - 86400000),
        path: '/api/admin/words/import/latest/:unitId',
        detail: 'legacy-private-operator-input',
      },
    ];
    const prisma = {
      adminAuditLog: {
        count: () => Promise.resolve(2),
        findMany: () => Promise.resolve(records),
      },
    };
    const service = new AdminService(
      prisma as unknown as PrismaService,
      null!,
      null!,
      null!,
    );
    const response = await service.listAudits({});
    const [older, recent] = response.items;
    expect(older.ip).toBe('');
    expect(recent.ip).toBe('192.0.2.80');
    expect(older.path).toBe('/api/admin/wallets/:childId/manual');
    expect(recent.path).toBe('/api/admin/words/import/latest/:unitId');
    expect(JSON.parse(older.detail)).toEqual({
      outcome: '成功',
      target: '…abc123',
      amount: 7,
    });
    expect(JSON.stringify(response)).not.toContain('private-');
    expect(records[0].ip).toBe('192.0.2.80');
  });
});
