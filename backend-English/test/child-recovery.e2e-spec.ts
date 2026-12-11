import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Child creation request recovery (e2e)', () => {
  let app: INestApplication<App>;
  const directory = mkdtempSync(join(__dirname, '..', 'prisma', '.e2e-child-'));

  beforeAll(async () => {
    const backend = join(__dirname, '..');
    process.env.DATABASE_URL = 'file:./' + basename(directory) + '/test.db';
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
    const account = (await api.post('/api/auth/family/register').send(credentials).expect(201)).body;
    return { account, api, credentials };
  }

  it('creates exactly once on simultaneous retries from two authenticated devices', async () => {
    const { account, api, credentials } = await register();
    const second = (await api.post('/api/auth/family/login').send(credentials).expect(201)).body;
    const body = { nickname: '星星', grade: 3, requestId: randomUUID() };
    const saved = await Promise.all([account.token, second.token].map((token, index) =>
      api.post('/api/children').auth(token, { type: 'bearer' })
        .send({ ...body, requestId: index ? body.requestId.toUpperCase() : body.requestId }).expect(201),
    ));
    expect(saved[0].body.id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    expect(saved[0].body.id).toBe(saved[1].body.id);
    expect(saved.filter(item => item.body.replayed === true)).toHaveLength(1);
    const children = (await api.get('/api/children').auth(second.token, { type: 'bearer' }).expect(200)).body;
    expect(children.currentChildId).toBe(saved[0].body.id);
    expect(children.items).toHaveLength(1);
    expect(children.items[0]).not.toHaveProperty('creationRequestFingerprint');
  });

  it('rejects altered forms, preserves sibling selection, and scopes request keys to a family', async () => {
    const { account, api } = await register();
    const other = (await register()).account;
    const db = app.get(PrismaService);
    const books = await db.textbook.findMany({ where: { grade: 3 }, take: 2 });
    expect(books).toHaveLength(2);
    const body = { nickname: '小小', grade: 3, textbookId: books[0].id, requestId: randomUUID() };
    const create = (token: string, fields: object) => api.post('/api/children').auth(token, { type: 'bearer' }).send(fields);
    const child = (await create(account.token, body).expect(201)).body;
    const distinctChild = (await create(other.token, body).expect(201)).body;
    expect(distinctChild.id).not.toBe(child.id);
    const sibling = (await create(account.token, { nickname: '同学', grade: 3 }).expect(201)).body;
    await api.post('/api/children/' + child.id + '/textbook').auth(account.token, { type: 'bearer' })
      .send({ textbookId: books[1].id }).expect(201);
    for (const changes of [{ nickname: '别的名字' }, { grade: 4 }, { textbookId: books[1].id }, { newWordsPerDay: 20 }]) {
      await create(account.token, { ...body, ...changes }).expect(409);
    }
    const replay = (await create(account.token, { ...body, nickname: '  小小  ', newWordsPerDay: 10 }).expect(201)).body;
    expect(replay).toMatchObject({ id: child.id, textbookId: books[1].id, replayed: true });
    const list = (await api.get('/api/children').auth(account.token, { type: 'bearer' }).expect(200)).body;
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
    const recovered = (await create({ ...profile, requestId }).expect(201)).body;
    const firstLegacy = (await create(profile).expect(201)).body;
    const secondLegacy = (await create(profile).expect(201)).body;
    expect(new Set([recovered.id, firstLegacy.id, secondLegacy.id]).size).toBe(3);
  });

  it('recovers a family binding after a lost response and never replaces an existing credential', async () => {
    const { account, api, credentials } = await register();
    const browser = (await api.post('/api/auth/browser').send({}).expect(201)).body;
    const originalChild = (await api.post('/api/children').auth(browser.token, { type: 'bearer' })
      .send({ nickname: '体验档案', grade: 3 }).expect(201)).body;
    const bind = (body: { username: string; password: string }) =>
      api.post('/api/auth/family/bind').auth(browser.token, { type: 'bearer' }).send(body);
    await bind(credentials).expect(409);
    const newCredentials = { username: 'bound-qa-' + randomBytes(8).toString('hex'), password: randomUUID() };
    await bind(newCredentials).expect(201);
    await bind(newCredentials).expect(409);
    const different = { username: newCredentials.username, password: randomUUID() };
    await bind(different).expect(409);
    await api.post('/api/auth/family/login').send(different).expect(401);
    const restored = (await api.post('/api/auth/family/login').send(newCredentials).expect(201)).body;
    const untouched = (await api.post('/api/auth/family/login').send(credentials).expect(201)).body;
    expect(restored.user.id).toBe(browser.user.id);
    expect(untouched.user.id).toBe(account.user.id);
    const children = (await api.get('/api/children').auth(restored.token, { type: 'bearer' }).expect(200)).body;
    expect(children.currentChildId).toBe(originalChild.id);
    expect(children.items).toHaveLength(1);
  });
});
