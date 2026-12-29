import type { AdminController } from '../src/admin/admin.controller';
import type { ReminderChecksController } from '../src/admin/reminder-checks.controller';
import type { AuthController } from '../src/auth/auth.controller';
import type { ChildrenController } from '../src/children/children.controller';
import type { EconomyController } from '../src/economy/economy.controller';
import type { MembershipController } from '../src/membership/membership.controller';
import type { RemindersController } from '../src/reminders/reminders.controller';
import type { ReportsController } from '../src/reports/reports.controller';
import type { TextbooksController, UnitsController } from '../src/textbooks/textbooks.controller';
import type { StudyController } from '../src/study/study.controller';
import type {
  PracticePacket,
  SessionResult,
} from '../../packages/contracts/api';

// Supertest declares body as any. Treat it as untrusted here, check the
// distinguishing fields of every HTTP response and retain the original
// value so tests still exercise the real JSON (including unexpected keys).
type ResponseBody = { body: unknown };
type Json<T> = T extends Date
  ? string
  : T extends object
    ? { [K in keyof T]: Json<T[K]> }
    : T;
type Payload<F extends (...args: never[]) => unknown> = Json<
  Awaited<ReturnType<F>>
>;
type Wallet = Payload<EconomyController['wallet']>;
type Field = 'number' | 'string' | 'boolean' | 'array' | 'object';

function fields<T extends object>(required: Partial<Record<keyof T, Field>>) {
  return ({ body }: ResponseBody): T => {
    if (!body || typeof body !== 'object' || Array.isArray(body))
      throw new Error('Expected a JSON response object');
    for (const [key, kind] of Object.entries(required)) {
      const value: unknown = Object.getOwnPropertyDescriptor(body, key)?.value;
      const actual = Array.isArray(value)
        ? 'array'
        : value === null
          ? 'null'
          : typeof value;
      if (actual !== kind)
        throw new Error('Invalid reply field ' + key + ' (' + actual + ')');
    }
    return body as T;
  };
}

export const reply = {
  recording({ body }: ResponseBody) {
    if (!Buffer.isBuffer(body)) throw new Error('Expected audio bytes');
    return body;
  },
  error: fields<{ message: string }>({ message: 'string' }),
  wechat: fields<Payload<AuthController['wechat']>>({token:'string'}),
  ticket: fields<{ticket:string}>({ticket:'string'}),
  snapshot: fields<Payload<AdminController['snapshot']>>({format:'string',items:'array'}),
  audits: fields<Payload<AdminController['audits']>>({items:'array'}),
  validation: fields<{ message: string[] }>({ message: 'array' }),
  browser: fields<Payload<AuthController['browser']>>({
    token: 'string',
    user: 'object',
    deviceKey: 'string',
  }),
  grant: fields<{grant:string; expiresIn:number}>({ grant:'string', expiresIn:'number' }),
  family: fields<Payload<AuthController['familyLogin']>>({
    token: 'string',
    user: 'object',
  }),
  recovery: fields<Payload<AuthController['recoveryCode']>>({
    recoveryCode: 'string',
  }),
  devices: fields<Payload<AuthController['devices']>>({ items: 'array' }),
  child: fields<Payload<ChildrenController['create']> & { replayed?: boolean }>(
    { id: 'string', grade: 'number' },
  ),
  children: fields<Payload<ChildrenController['list']>>({ items: 'array' }),
  goal: fields<Payload<ChildrenController['updateDailyGoal']>>({
    newWordsPerDay: 'number',
  }),
  imported: fields<Payload<ChildrenController['importOffline']>>({
    count: 'number',
    childId: 'string',
  }),
  packet: fields<PracticePacket>({ sessionId: 'string', words: 'array' }),
  today: fields<Payload<StudyController['today']>>({
    words: 'array',
    needChild: 'boolean',
  }),
  score: fields<SessionResult>({ correct: 'number', total: 'number' }),
  progress: fields<Payload<StudyController['list']>>({
    open: 'array',
    recent: 'array',
  }),
  checkpoint: fields<Payload<StudyController['checkpoint']>>({
    sessionId: 'string',
    version: 'number',
  }),
  detail: fields<Payload<StudyController['detail']>>({
    packet: 'object',
    state: 'object',
  }),
  review: fields<Payload<StudyController['review']>>({ words: 'array' }),
  wrongWords: fields<Payload<StudyController['wrongWords']>>({
    items: 'array',
  }),
  textbooks: fields<Payload<TextbooksController['list']>>({ items: 'array' }),
  unit: fields<Payload<UnitsController['words']>>({ unit: 'object', words: 'array' }),
  report: fields<Payload<ReportsController['weekly']>>({
    studiedCount: 'number',
    daily: 'array',
  }),
  wallet: fields<Extract<Wallet, { balance: number }>>({ balance: 'number' }),
  credits: fields<Extract<Wallet, { nextCursor: number }>>({
    nextCursor: 'number',
    ledger: 'array',
    hasMore: 'boolean',
  }),
  shop: fields<Payload<EconomyController['shop']>>({ items: 'array' }),
  purchase: fields<Payload<EconomyController['buy']>>({
    alreadyOwned: 'boolean',
  }),
  orders: fields<Payload<MembershipController['listOrders']>>({
    items: 'array',
  }),
  order: fields<Payload<MembershipController['sync']>>({ order: 'object' }),
  reminder: fields<Payload<RemindersController['status']>>({
    accepted: 'boolean',
  }),
  preview: fields<Payload<RemindersController['preview']>>({
    parentId: 'string',
  }),
  batch: fields<Payload<ReminderChecksController['runCheck']>>({
    sent: 'number',
  }),
  admin: fields<Payload<AdminController['login']>>({ token: 'string' }),
  words: fields<Payload<AdminController['previewImport']>>({
    rows: 'array',
    previewId: 'string',
  }),
};
