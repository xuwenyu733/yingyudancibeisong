import { randomBytes } from 'node:crypto';
import { adminAuthSecret, validateEnv } from './env';

describe('separate administrator and learner credentials', () => {
  const before = process.env;
  beforeEach(() => {
    process.env = { ...before, AUTH_SECRET: randomBytes(32).toString('hex') };
    delete process.env.WECHAT_PAY_SKIP_NOTIFY_VERIFY;
  });
  afterEach(() => { process.env = before; });

  it('keeps a separate derived value when the override is absent', () => {
    delete process.env.ADMIN_AUTH_SECRET;
    expect(validateEnv).not.toThrow();
    expect(adminAuthSecret()).not.toEqual(process.env.AUTH_SECRET);
  });
  it('checks a configured administrator secret as strictly as the learner one', () => {
    process.env.ADMIN_AUTH_SECRET = randomBytes(8).toString('hex');
    expect(validateEnv).toThrow('ADMIN_AUTH_SECRET');
    process.env.ADMIN_AUTH_SECRET = process.env.AUTH_SECRET;
    expect(validateEnv).toThrow('ADMIN_AUTH_SECRET');
    process.env.ADMIN_AUTH_SECRET = randomBytes(32).toString('hex');
    expect(validateEnv).not.toThrow();
  });
});
