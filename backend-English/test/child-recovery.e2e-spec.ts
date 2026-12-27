import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { reply } from './response';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Child creation request recovery (e2e)', () => {
  let app: INestApplication<App>;
  const directory = mkdtempSync(join(__dirname, '..', 'prisma', '.e2e-child-'));

  beforeAll(async () => {
    const backend = join(__dirname, '..');
    // The generated Prisma client can live in a shared dependency directory.
    process.env.DATABASE_URL = 'file:' + join(directory, 'test.db').replaceAll('\\', '/');
    process.env.AUTH_SECRET = randomBytes(32).toString('hex');
    process.env.WECHAT_DEV_LOGIN = '1';
    writeFileSync(join(directory, 'test.db'), '', { flag: 'wx' });
    execFileSync(process.execPath, [join(backend, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
      cwd: backend,
      env: process.env,
    });
    const fixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = fixture.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  }, 25_000);

  afterAll(async () => {
    await app?.close();
    // Prisma owns only this single temporary SQLite database and its journal.
    for (const name of ['test.db', 'test.db-journal', 'test.db-shm', 'test.db-wal']) {
      rmSync(join(directory, name), { force: true });
    }
    rmdirSync(directory);
  });

  async function register() {
    const api = request(app.getHttpServer());
    const credentials = { username: 'child-qa-' + randomBytes(8).toString('hex'), password: randomUUID() };
    const account = reply.family(await api.post('/api/auth/family/register').send({...credentials,guardianConsent:'children-v1'}).expect(201));
    return { account, api, credentials };
  }

  it('prevents HTTP storage of login, child and report responses including signed-out requests', async () => {
    const { api, credentials } = await register();
    const checkPolicy = (res: request.Response) => {
      expect(res.headers['cache-control']).toBe('private, no-store');
    };
    const login = await api.post('/api/auth/family/login').send(credentials).expect(201).expect(checkPolicy);
    const token = reply.family(login).token;
    await api.post('/api/children').auth(token, { type: 'bearer' })
      .send({ nickname: '本地测试', grade: 3 }).expect(201).expect(checkPolicy);
    for (const path of ['/api/children', '/api/study/today', '/api/reports/weekly']) {
      await api.get(path).auth(token, { type: 'bearer' }).expect(200).expect(checkPolicy);
      await api.get(path).expect(401).expect(checkPolicy);
    }
  });

  it('creates exactly once on simultaneous retries from two authenticated devices', async () => {
    const { account, api, credentials } = await register();
    const second = reply.family(await api.post('/api/auth/family/login').send(credentials).expect(201));
    const body = { nickname: '星星', grade: 3, requestId: randomUUID() };
    const saved = await Promise.all([account.token, second.token].map((token, index) =>
      api.post('/api/children').auth(token, { type: 'bearer' })
        .send({ ...body, requestId: index ? body.requestId.toUpperCase() : body.requestId }).expect(201),
    ));
    expect(reply.child(saved[0]).id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    expect(reply.child(saved[0]).id).toBe(reply.child(saved[1]).id);
    expect(saved.filter(item => reply.child(item).replayed === true)).toHaveLength(1);
    const children = reply.children(await api.get('/api/children').auth(second.token, { type: 'bearer' }).expect(200));
    expect(children.currentChildId).toBe(reply.child(saved[0]).id);
    expect(children.items).toHaveLength(1);
    expect(children.items[0]).not.toHaveProperty('creationRequestFingerprint');
  });

  it('rejects altered forms, preserves sibling selection, and scopes request keys to a family', async () => {
    const { account, api, credentials } = await register();
    const other = (await register()).account;
    const db = app.get(PrismaService);
    const books = await db.textbook.findMany({ where: { grade: 3, id: { startsWith: 'pep-g3' } }, orderBy: { id: 'asc' }, take: 2 });
    expect(books).toHaveLength(2);
    const body = { nickname: '小小', grade: 3, textbookId: books[0].id, requestId: randomUUID() };
    const create = (token: string, fields: object) => api.post('/api/children').auth(token, { type: 'bearer' }).send(fields);
    const child = reply.child(await create(account.token, body).expect(201));
    const distinctChild = reply.child(await create(other.token, body).expect(201));
    expect(distinctChild.id).not.toBe(child.id);
    const sibling = reply.child(await create(account.token, { nickname: '同学', grade: 3 }).expect(201));
    const gate = await api.post('/api/auth/guardian/unlock').auth(account.token, { type: 'bearer' }).send(credentials).expect(201);
    const approved = reply.grant(gate);
    await api.post('/api/children/' + child.id + '/textbook').auth(account.token, { type: 'bearer' }).set('X-Guardian-Grant', approved.grant)
      .send({ textbookId: books[1].id }).expect(201);
    for (const changes of [{ nickname: '别的名字' }, { grade: 4 }, { textbookId: books[1].id }, { newWordsPerDay: 20 }]) {
      await create(account.token, { ...body, ...changes }).expect(409);
    }
    const replay = reply.child(await create(account.token, { ...body, nickname: '  小小  ', newWordsPerDay: 10 }).expect(201));
    expect(replay).toMatchObject({ id: child.id, textbookId: books[1].id, replayed: true });
    const list = reply.children(await api.get('/api/children').auth(account.token, { type: 'bearer' }).expect(200));
    expect(list.currentChildId).toBe(sibling.id);
    expect(list.items).toHaveLength(2);
  });

  it('validates supplied keys and rolls back a child when setting it as current fails', async () => {
    const { account, api } = await register();
    const db = app.get(PrismaService);
    const create = (body: object) => api.post('/api/children').auth(account.token, { type: 'bearer' }).send(body);
    const profile = { nickname: '小树', grade: 3 };
    for (const requestId of ['not-a-uuid', null, 7]) {
      await create({ ...profile, requestId }).expect(400);
    }
    await db.$executeRawUnsafe('CREATE TRIGGER "fixture_reject_parent_selection" BEFORE UPDATE OF "currentChildId" ON "Parent" BEGIN SELECT RAISE(ABORT, \'fixture selection failure\'); END');
    const requestId = randomUUID();
    try {
      await create({ ...profile, requestId }).expect(500);
      expect(await db.child.count({ where: { parentId: account.user.id } })).toBe(0);
      expect((await db.parent.findUniqueOrThrow({ where: { id: account.user.id } })).currentChildId).toBeNull();
    } finally {
      await db.$executeRawUnsafe('DROP TRIGGER "fixture_reject_parent_selection"');
    }
    const recovered = reply.child(await create({ ...profile, requestId }).expect(201));
    const firstLegacy = reply.child(await create(profile).expect(201));
    const secondLegacy = reply.child(await create(profile).expect(201));
    expect(new Set([recovered.id, firstLegacy.id, secondLegacy.id]).size).toBe(3);
  });

  it('recovers a family binding after a lost response and never replaces an existing credential', async () => {
    const { account, api, credentials } = await register();
    const browser = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const originalChild = reply.child(await api.post('/api/children').auth(browser.token, { type: 'bearer' })
      .send({ nickname: '体验档案', grade: 3 }).expect(201));
    const bind = (body: { username: string; password: string }, token = browser.token) =>
      api.post('/api/auth/family/bind').auth(token, { type: 'bearer' }).send({...body,guardianConsent:'children-v1'});
    await bind(credentials).expect(409);
    const newCredentials = { username: 'bound-qa-' + randomBytes(8).toString('hex'), password: randomUUID() };
    const bound = reply.family(await bind(newCredentials).expect(201));
    // If the response is lost, the trial session is retired. Credentials recover the same family.
    await bind(newCredentials).expect(401);
    await bind(newCredentials, bound.token).expect(409);
    const different = { username: newCredentials.username, password: randomUUID() };
    await bind(different, bound.token).expect(409);
    await api.post('/api/auth/family/login').send(different).expect(401);
    const restored = reply.family(await api.post('/api/auth/family/login').send(newCredentials).expect(201));
    const untouched = reply.family(await api.post('/api/auth/family/login').send(credentials).expect(201));
    expect(restored.user.id).toBe(browser.user.id);
    expect(untouched.user.id).toBe(account.user.id);
    const children = reply.children(await api.get('/api/children').auth(restored.token, { type: 'bearer' }).expect(200));
    expect(children.currentChildId).toBe(originalChild.id);
    expect(children.items).toHaveLength(1);
  });

  it('retires browser credentials on binding, without losing the family or reopening it after reset', async () => {
    const api = request(app.getHttpServer());
    const trial = async (deviceKey?: string) =>
      reply.browser(await api.post('/api/auth/browser').send({ deviceKey }).expect(201));
    const read = (token: string) => api.get('/api/children').auth(token, { type: 'bearer' });
    const first = await trial();
    const child = reply.child(await api.post('/api/children').auth(first.token, { type: 'bearer' })
      .send({ nickname: '原体验档案', grade: 2 }).expect(201));
    const returning = await trial(first.deviceKey);
    expect(reply.children(await read(returning.token).expect(200)).currentChildId).toBe(child.id);
    const credentials = { username: 'trial-' + randomBytes(8).toString('hex'), password: randomUUID() };
    const bound = reply.family(await api.post('/api/auth/family/bind').auth(returning.token, { type: 'bearer' })
      .send({...credentials,guardianConsent:'children-v1'}).expect(201));
    const oldDevice = async () => {
      const denial = reply.error(await api.post('/api/auth/browser').send({ deviceKey: first.deviceKey }).expect(403));
      expect(denial.message).toContain('已绑定家庭账号');
      expect(denial).not.toHaveProperty('token');
      expect(denial).not.toHaveProperty('user');
    };
    await oldDevice();
    await read(first.token).expect(401);
    await read(returning.token).expect(401);
    expect(reply.children(await read(bound.token).expect(200)).currentChildId).toBe(child.id);
    const next = await trial();
    expect(next.user.id).not.toBe(first.user.id);
    expect(reply.children(await read(next.token).expect(200)).items).toEqual([]);
    const recovery = reply.recovery(await api.post('/api/auth/family/recovery-code').auth(bound.token, { type: 'bearer' })
      .send(credentials).expect(201));
    const reset = reply.family(await api.post('/api/auth/family/reset').send({
      username: credentials.username, recoveryCode: recovery.recoveryCode, password: randomUUID(),
    }).expect(201));
    await oldDevice();
    await read(bound.token).expect(401);
    expect(reply.children(await read(reset.token).expect(200)).currentChildId).toBe(child.id);
    expect((await trial(next.deviceKey)).user.id).toBe(next.user.id);
  });
});
