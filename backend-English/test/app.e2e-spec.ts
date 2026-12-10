import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { execFileSync } from 'child_process';
import { randomBytes } from 'crypto';
import { existsSync, mkdtempSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'fs';
import { basename, join } from 'path';
import request from 'supertest';
import { App } from 'supertest/types';

import { AppModule } from './../src/app.module';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;
  const dir = mkdtempSync(join(__dirname, '..', 'prisma', '.e2e-'));
  const dbPath = join(dir, 'test.db');

  beforeAll(() => {
    process.env.DATABASE_URL = 'file:./' + basename(dir) + '/test.db';
    process.env.AUTH_SECRET = randomBytes(32).toString('hex');
    process.env.WECHAT_DEV_LOGIN = '1';
    writeFileSync(dbPath, '', { flag: 'wx' });
    const prismaCli = join(__dirname, '..', 'node_modules', 'prisma', 'build', 'index.js');
    execFileSync(process.execPath, [prismaCli, 'db', 'push', '--skip-generate'], {
      cwd: join(__dirname, '..'),
      env: process.env,
      stdio: 'inherit',
    });
    expect(statSync(dbPath).size).toBeGreaterThan(0);
  });

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
  });

  it('/api/health (GET)', () => {
    return request(app.getHttpServer()).get('/api/health').expect(200).expect({
      ok: true,
      service: 'word-quest-server',
    });
  });

  afterEach(async () => {
    await app?.close();
  });

  it('keeps browser families separate and restores the saved daily goal', async () => {
    const api = request(app.getHttpServer());
    const first = (await api.post('/api/auth/browser').send({}).expect(201)).body;
    const second = (await api.post('/api/auth/browser').send({}).expect(201)).body;
    expect(first.user.id).not.toBe(second.user.id);
    const child = (await api.post('/api/children').auth(first.token, { type: 'bearer' })
      .send({ nickname: '小满', grade: 3, newWordsPerDay: 15 }).expect(201)).body;
    const returning = (await api.post('/api/auth/browser')
      .send({ deviceKey: first.deviceKey }).expect(201)).body;
    const own = (await api.get('/api/children').auth(returning.token, { type: 'bearer' }).expect(200)).body;
    expect(own.items).toEqual([expect.objectContaining({ id: child.id, newWordsPerDay: 15 })]);
    const other = (await api.get('/api/children').auth(second.token, { type: 'bearer' }).expect(200)).body;
    expect(other.items).toEqual([]);
  });

  afterAll(() => {
    if (existsSync(dbPath)) unlinkSync(dbPath);
    rmdirSync(dir);
  });
});
