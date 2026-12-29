import { randomBytes, scryptSync, timingSafeEqual } from 'crypto';

const KEYLEN = 64;

// Applies to newly set admin credentials only. Keep existing sign-in compatible.
export function validNewAdminPassword(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  const length = Array.from(value).length;
  return length >= 15 && length <= 128;
}

export const DEV_ADMIN_CREDENTIALS = [
  { username: 'superadmin', password: 'SuperAdmin123!', role: 'SUPER_ADMIN' },
  { username: 'admin', password: 'Admin123!', role: 'ADMIN' },
] as const;

export function isPublishedAdminPassword(password: string): boolean {
  return DEV_ADMIN_CREDENTIALS.some((entry) => entry.password === password);
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, KEYLEN).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const actual = scryptSync(password, salt, KEYLEN);
  const expected = Buffer.from(hash, 'hex');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}
