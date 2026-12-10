import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { execFileSync } from 'child_process';
import { createCipheriv, generateKeyPairSync, randomBytes, randomUUID, sign } from 'crypto';
import { existsSync, mkdtempSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'fs';
import { basename, join } from 'path';
import request from 'supertest';
import { App } from 'supertest/types';

import { AppModule } from './../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { validateEnv } from '../src/common/env';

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

    app = moduleFixture.createNestApplication({rawBody:true});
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


  it('restores an existing child on a second device with family login', async () => {
    const api = request(app.getHttpServer());
    const original = (await api.post('/api/auth/browser').send({}).expect(201)).body;
    const child = (await api.post('/api/children').auth(original.token, { type: 'bearer' })
      .send({ nickname: '已有档案', grade: 3 }).expect(201)).body;
    const credentials = { username: 'e2e-' + randomBytes(5).toString('hex'), password: randomBytes(16).toString('hex') };
    await api.post('/api/auth/family/bind').auth(original.token, { type: 'bearer' }).send(credentials).expect(201);
    const migrated = (await api.post('/api/auth/family/login').send(credentials).expect(201)).body;
    expect(migrated.user.id).toBe(original.user.id);
    const result = (await api.get('/api/children').auth(migrated.token, { type: 'bearer' }).expect(200)).body;
    expect(result.currentChildId).toBe(child.id);
  });

  it('commits a practice one time and rolls back a practice with an invalid final answer', async () => {
    const api = request(app.getHttpServer());
    const auth = (await api.post('/api/auth/family/register').send({
      username: 'e2e-' + randomBytes(5).toString('hex'), password: randomBytes(16).toString('hex'),
    }).expect(201)).body;
    const post = (path: string) => api.post('/api' + path).auth(auth.token, { type: 'bearer' });
    const child = (await post('/children').send({ nickname: '结算测试', grade: 3 }).expect(201)).body;
    const group = (await post('/study/practice').send({ mode: 'normal' }).expect(201)).body;
    const payload = {
      sessionId: group.sessionId,
      answers: group.words.map((word: { id: string; exercise: string; spelling: string; meaning: string }) => ({
        wordId: word.id, answer: ['spell', 'write'].includes(word.exercise) ? word.spelling.split('/')[0].trim() : word.meaning,
      })),
    };
    const invalid = { ...payload, answers: payload.answers.map((item: {wordId: string; answer: string}, index: number) =>
      index === payload.answers.length - 1 ? { ...item, answer: ' ' } : item) };
    await post('/study/sessions').send(invalid).expect(400);
    const db = app.get(PrismaService);
    expect(await db.studyAttempt.count({ where: { childId: child.id } })).toBe(0);
    expect(await db.reviewState.count({ where: { childId: child.id } })).toBe(0);
    const submissions = await Promise.all([
      post('/study/sessions').send(payload).expect(201), post('/study/sessions').send(payload).expect(201),
    ]);
    expect(submissions[0].body).toEqual(submissions[1].body);
    expect(await db.studyAttempt.count({ where: { childId: child.id } })).toBe(payload.answers.length);
    expect(await db.walletLedger.count({ where: { childId: child.id } })).toBe(1);
    expect(submissions[0].body.earnedPoints).toBe(payload.answers.length * 10);
    const word = group.words[0];
    await db.reviewState.update({ where: { childId_wordId: { childId: child.id, wordId: word.id } },
      data: { box: 4, nextReviewAt: new Date(), lastStudiedAt: new Date(Date.now() - 8 * 86_400_000) } });
    const recall = (await post('/study/practice').send({ mode: 'review', wordIds: [word.id] }).expect(201)).body;
    expect(recall.words[0].exercise).toBe('write');
    await post('/study/sessions').send({ sessionId: recall.sessionId, answers: [{ wordId: word.id, answer: word.spelling }] }).expect(201);
    const report = (await api.get('/api/reports/weekly').auth(auth.token, { type: 'bearer' }).expect(200)).body;
    expect(report.delayedRecall).toEqual({ total: 1, correct: 1, accuracy: 100 });
  });

  it('checks a signed payment once, rejects amount mismatches, and keeps query timeouts pending', async () => {
    const api = request(app.getHttpServer());
    const auth = (await api.post('/api/auth/browser').send({}).expect(201)).body;
    const db = app.get(PrismaService);
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const saved = { ...process.env };
    process.env.WECHAT_APPID = 'payment-lab';
    process.env.WECHAT_MCH_ID = 'merchant-lab';
    process.env.WECHAT_MCH_SERIAL_NO = 'merchant-serial-lab';
    process.env.WECHAT_MCH_PRIVATE_KEY = String(privateKey.export({ type: 'pkcs8', format: 'pem' }));
    process.env.WECHAT_API_V3_KEY = randomBytes(16).toString('hex');
    process.env.WECHAT_PAY_NOTIFY_URL = 'https://payment-lab.example.test/notify';
    process.env.WECHAT_PLATFORM_PUBLIC_KEY = String(publicKey.export({ type: 'spki', format: 'pem' }));
    const checkout = await db.order.create({
      data: { id: randomUUID(), outTradeNo: randomUUID(), planId: 'month', parentId: auth.user.id, channel: 'wechat', amount: 900, status: 'pending' },
    });
    const outTradeNo = checkout.outTradeNo!;
    const nonce = 'twelve-bytes';
    const timestamp = String(Math.floor(Date.now() / 1000));
    function notification(total: number) {
      const cipher = createCipheriv('aes-256-gcm', Buffer.from(process.env.WECHAT_API_V3_KEY!), nonce);
      const payload = { out_trade_no: outTradeNo, transaction_id: 'transaction-lab', trade_state: 'SUCCESS', appid: 'payment-lab', mchid: 'merchant-lab', amount: { total } };
      const sealed = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final(), cipher.getAuthTag()]);
      const body = JSON.stringify({ resource: { nonce, ciphertext: sealed.toString('base64') } });
      const signature = sign('RSA-SHA256', Buffer.from([timestamp, nonce, body, ''].join('\n')), privateKey).toString('base64');
      return api.post('/api/pay/wechat/notify').set('Content-Type','application/json')
        .set('Wechatpay-Timestamp', timestamp).set('Wechatpay-Nonce', nonce).set('Wechatpay-Signature', signature).send(body);
    }
    try {
      await notification(901).expect(400);
      await notification(900).set('Wechatpay-Signature', 'invalid-signature').expect(400);
      const query = jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new DOMException('query timeout', 'TimeoutError'));
      await api.post('/api/membership/orders/' + checkout.id + '/sync').auth(auth.token,{type:'bearer'}).expect(503);
      query.mockRestore();
      expect((await db.order.findUniqueOrThrow({where:{id:checkout.id}})).status).toBe('pending');
      await notification(900).expect(200);
      const first = await db.membership.findUniqueOrThrow({where:{parentId:auth.user.id}});
      await notification(900).expect(200);
      const second = await db.membership.findUniqueOrThrow({where:{parentId:auth.user.id}});
      expect(second.endAt).toEqual(first.endAt);
      process.env.NODE_ENV = 'production';
      process.env.WECHAT_PAY_SKIP_NOTIFY_VERIFY = '1';
      delete process.env.WECHAT_PLATFORM_PUBLIC_KEY;
      expect(() => validateEnv()).toThrow(/签名/);
      await notification(900).expect(400);
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
      Object.assign(process.env, saved);
    }
  });


  it('previews a bulk vocabulary correction before publishing it atomically', async () => {
    const api = request(app.getHttpServer()), db = app.get(PrismaService);
    const admin = (await api.post('/api/admin/auth/login').send({ username: 'admin', password: 'Admin123!' }).expect(201)).body;
    const word = await db.word.findFirstOrThrow({ where: { spelling: 'hello' } });
    const publish = (path: string) => api.post('/api/admin/words/import/' + path).auth(admin.token, { type: 'bearer' });
    const data = { unitId: word.unitId, rows: 'hello\t你好，见面打招呼\nlantern\t灯笼' };
    const view = (await publish('preview').send(data).expect(201)).body;
    expect(view.rows.map((row: {before: unknown}) => Boolean(row.before))).toEqual([true, false]);
    expect((await db.word.findUniqueOrThrow({ where: { id: word.id } })).meaning).toBe(word.meaning);
    await publish('publish').send({ ...data, previewId: view.previewId }).expect(201);
    expect((await db.word.findUniqueOrThrow({ where: { id: word.id } })).meaning).toBe('你好，见面打招呼');
    expect(await db.word.count({ where: { spelling: 'lantern', unitId: word.unitId } })).toBe(1);
    await publish('publish').send({ ...data, previewId: view.previewId }).expect(400);
  });

  afterAll(() => {
    if (existsSync(dbPath)) unlinkSync(dbPath);
    rmdirSync(dir);
  });
});
