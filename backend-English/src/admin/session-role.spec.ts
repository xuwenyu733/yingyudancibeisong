import { randomBytes } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import { AdminAuthService } from './admin-auth.service';
import { hashPassword } from './password';
import type { PrismaService } from '../prisma/prisma.service';

describe('operator identity while role definitions change', () => {
  const previous = process.env.ADMIN_AUTH_SECRET;
  beforeAll(() => {
    process.env.ADMIN_AUTH_SECRET = randomBytes(32).toString('hex');
  });
  afterAll(() => {
    if (previous === undefined) delete process.env.ADMIN_AUTH_SECRET;
    else process.env.ADMIN_AUTH_SECRET = previous;
  });

  it('does not start a session with a missing role and honors valid editor accounts', async () => {
    const password = randomBytes(32).toString('hex');
    const record = {
      username: 'role-fixture',
      id: 'local-role-check',
      enabled: true,
      role: '',
      passwordHash: hashPassword(password),
      sessionRevision: 0,
      createdAt: new Date(),
    };
    const storage = {
      adminUser: { findUnique: () => Promise.resolve({ ...record }) },
    };
    const service = new AdminAuthService(storage as unknown as PrismaService);
    await expect(
      service.login(record.username, password, 'local-fixture'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    record.role = 'EDITOR';
    const result = await service.login(
      record.username,
      password,
      'local-fixture',
    );
    expect((await service.verify(result.token)).role).toBe('EDITOR');
    record.enabled = false;
    await expect(service.verify(result.token)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
