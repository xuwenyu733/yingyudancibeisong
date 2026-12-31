import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { execFileSync } from 'child_process';
import { createHash, createCipheriv, createHmac, generateKeyPairSync, randomBytes, randomUUID, sign } from 'crypto';
import { existsSync, mkdtempSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import { reply } from './response';
import { App } from 'supertest/types';

import { makeOfflineArchive } from '../src/children/offline-archive';
import { AppModule } from './../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { resolveCorsOptions } from '../src/common/cors';
import { toPublicWord } from '../src/common/word';
import { pepWords } from '../src/data/pep-catalog';
import { adminAuthSecret, validateEnv } from '../src/common/env';
import { AdminService } from '../src/admin/admin.service';
import { DEV_ADMIN_CREDENTIALS, hashPassword } from '../src/admin/password';
import { WalletService } from '../src/economy/wallet.service';
import { ShopService } from '../src/economy/shop.service';
import { RemindersService } from '../src/reminders/reminders.service';
import { MissionService } from '../src/economy/mission.service';
import { DataStore } from '../src/store/data.store';
import { addDays, shanghaiDate } from '../src/common/day';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;
  const dir = mkdtempSync(join(__dirname, '..', 'prisma', '.e2e-'));
  const dbPath = join(dir, 'test.db');

  beforeAll(() => {
    // The generated Prisma client can live in a shared dependency directory.
    process.env.DATABASE_URL = 'file:' + dbPath.replaceAll('\\', '/');
    process.env.AUTH_SECRET = randomBytes(32).toString('hex');
    process.env.WECHAT_DEV_LOGIN = '1';
    writeFileSync(dbPath, '', { flag: 'wx' });
    const prismaCli = join(__dirname, '..', 'node_modules', 'prisma', 'build', 'index.js');
    execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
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
  }, 15_000);

  it('/api/health (GET)', () => {
    return request(app.getHttpServer()).get('/api/health').expect(200).expect({
      ok: true,
      service: 'word-quest-server',
    });
  });

  afterEach(async () => {
    await app?.close();
  });

  it('serves just the requested school recording with safe range handling and immutable names', async () => {
    const api = request(app.getHttpServer());
    const word = toPublicWord(pepWords[0]);
    expect(word.exampleZh).toBeTruthy();
    expect(word.audioUrl).toMatch(/^pronunciation\/[0-9a-f]{24}\.mp3$/);
    expect(word.exampleAudioUrl).toMatch(/^pronunciation\/[0-9a-f]{24}\.mp3$/);
    const sentence = await api.get('/api/' + word.exampleAudioUrl).expect(200).expect('Content-Type', /audio\/mpeg/);
    expect(word.exampleAudioUrl).toContain(createHash('sha256').update(reply.recording(sentence)).digest('hex').slice(0, 24));
    expect(word.exampleAudioUrl).not.toBe(word.audioUrl);
    const url = '/api/' + word.audioUrl;
    const response = await api.get(url).expect(200).expect('Content-Type', /audio\/mpeg/);
    const full = reply.recording(response);
    expect(full.length).toBeGreaterThan(1000);
    expect(word.audioUrl).toContain(createHash('sha256').update(full).digest('hex').slice(0, 24));
    await api.head(url).expect(200).expect('Content-Length', String(full.length));
    const head = await api.get(url).set('Range', 'bytes=0-1').expect(206)
      .expect('Content-Range', 'bytes 0-1/' + full.length).expect('Content-Length', '2');
    expect(reply.recording(head)).toEqual(full.subarray(0, 2));
    const last = await api.get(url).set('Range', 'bytes=-3').expect(206);
    expect(reply.recording(last)).toEqual(full.subarray(-3));
    await api.get(url).set('Range', 'bytes=' + full.length + '-').expect(416)
      .expect('Content-Range', 'bytes */' + full.length);
    await api.get(url).set('If-Range', '"old"').set('Range','bytes=0-7').expect(200)
      .expect('Content-Length', String(full.length));
    await api.get(url).set('If-None-Match', response.headers.etag).expect(304);
    await api.get('/api/pronunciation/000000000000000000000000.mp3').expect(404);
    await api.get('/api/pronunciation/w00.mp3').expect(404);
  });

  it('emits production browser permissions only for the configured source', async () => {
    const options = resolveCorsOptions({ NODE_ENV: 'production', CORS_ORIGINS: 'https://learn.example.test' });
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const server: INestApplication<App> = moduleFixture.createNestApplication();
    server.enableCors(options);
    server.setGlobalPrefix('api');
    try {
      await server.init();
      const browser = request(server.getHttpServer());
      await browser.options('/api/health')
        .set('Origin', 'https://learn.example.test')
        .set('Access-Control-Request-Method', 'GET')
        .expect(204)
        .expect('Access-Control-Allow-Origin', 'https://learn.example.test')
        .expect('Access-Control-Allow-Credentials', 'true');
      const unrelated = await browser.get('/api/health').set('Origin', 'https://other.example.test').expect(200);
      expect(unrelated.headers['access-control-allow-origin']).toBeUndefined();
      await browser.get('/api/health').expect(200);
    } finally {
      await server.close();
    }
  });

  it('keeps browser families separate and restores the saved daily goal', async () => {
    const api = request(app.getHttpServer());
    const first = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const second = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    expect(first.user.id).not.toBe(second.user.id);
    const child = reply.child(await api.post('/api/children').auth(first.token, { type: 'bearer' })
      .send({ nickname: '小满', grade: 3, newWordsPerDay: 15 }).expect(201));
    const returning = reply.browser(await api.post('/api/auth/browser')
      .send({ deviceKey: first.deviceKey }).expect(201));
    const own = reply.children(await api.get('/api/children').auth(returning.token, { type: 'bearer' }).expect(200));
    expect(own.items).toEqual([expect.objectContaining({ id: child.id, newWordsPerDay: 15 })]);
    const other = reply.children(await api.get('/api/children').auth(second.token, { type: 'bearer' }).expect(200));
    expect(other.items).toEqual([]);
  });


  it('shares a draft and one immutable receipt across family devices without handing over sibling data', async () => {
    const api=request(app.getHttpServer());
    const credentials={username:'sync-'+randomBytes(4).toString('hex'),password:randomBytes(12).toString('hex')};
    const a=reply.family(await api.post('/api/auth/family/register').set('User-Agent','Windows NT 10.0').send({...credentials,guardianConsent:'children-v1'}).expect(201)).token;
    const b=reply.family(await api.post('/api/auth/family/login').set('User-Agent','iPhone').send(credentials).expect(201)).token;
    const other=reply.family(await api.post('/api/auth/family/register').send({guardianConsent:'children-v1',...credentials,username:credentials.username+'z'}).expect(201)).token;
    const as=(token:string)=>({
      post:(path:string)=>api.post('/api'+path).auth(token,{type:'bearer'}),
      get:(path:string)=>api.get('/api'+path).auth(token,{type:'bearer'}),
    });
    const add=async (token:string,nickname:string)=>reply.child(await as(token).post('/children').send({nickname,grade:1,textbookId:'pep-g1a-v1'}).expect(201));
    const first=await add(a,'桃子');
    const {sessionId,words}=reply.packet(await as(a).post('/study/practice').send({focus:'today',mode:'normal'}).expect(201));
    expect(words.length).toBeGreaterThan(1);
    const answers=words.map((w:{id:string;exercise:string;meaning:string;spelling:string})=>({wordId:w.id,answer:['listen','read'].includes(w.exercise)?w.meaning:w.spelling}));
    const state={title:'今日练习',answers:answers.slice(0,1),cursor:1,typed:'a',
      steps:words.map((_:unknown,word:number)=>({word,retry:false})),result:{earnedPoints:999999},words:[{spelling:'fake'}]};
    const draft={sessionId,route:'normal||today|',version:0,editId:'first-edit',state};
    const write=(token:string,data:object)=>as(token).post('/study/continuity').set('X-Learning-Child',first.id).send(data);
    const detail='/study/continuity/'+sessionId;
    await write(a,{...draft,state:{...state,cursor:444}}).expect(400);
    await write(a,{...draft,state:{...state,answers:[{wordId:'unrelated',answer:'1'}]}}).expect(400);
    const saved=reply.checkpoint(await write(a,draft).expect(201));
    expect(saved.version).toBe(1);
    expect(reply.checkpoint(await write(a,draft).expect(201))).toEqual(saved);
    const list=reply.progress(await as(b).get('/study/continuity').expect(200));
    expect(list.open[0].sessionId).toBe(sessionId);
    const pull=reply.detail(await as(b).get(detail).expect(200));
    expect(pull.packet.words[0]).toHaveProperty('spelling', words[0].spelling);
    expect(pull.state.result).toBeUndefined();
    expect(pull.state.words).toBeUndefined();
    expect(pull.state.typed).toBe('a');
    const sibling=await add(b,'樱桃');
    await add(other,'小柚');
    await as(b).get(detail).set('X-Learning-Child',sibling.id).expect(404);
    await as(b).post('/study/continuity').set('X-Learning-Child',sibling.id).send(draft).expect(404);
    await as(other).get(detail).expect(404);
    await write(other,draft).expect(404);
    const newEdit={...draft,version:1,editId:'phone-edit',state:{...state,typed:'apple'}};
    await write(b,newEdit).expect(201);
    await write(a,{...draft,editId:'pc-edit',version:1}).expect(409);
    await write(b,{...draft,editId:'third-edit',version:2,state:{...state,answers:[{...answers[0],answer:'changed'}]}}).expect(409);
    await as(a).post('/study/sessions').send({sessionId,answers,syncVersion:1}).expect(409);
    await as(b).post('/study/sessions').send({sessionId,answers:answers.slice(0,-1),syncVersion:2}).expect(400);
    expect(reply.detail(await as(a).get(detail).set('X-Learning-Child',first.id).expect(200)).version).toBe(2);
    const result=reply.score(await as(b).post('/study/sessions').send({sessionId,answers,syncVersion:2}).expect(201));
    expect(result.correct).toBe(words.length);
    await write(b,{...draft,version:2}).expect(409);
    const replay=reply.score(await as(a).post('/study/sessions').send({sessionId,answers,syncVersion:1}).expect(201));
    expect(replay).toEqual(result);
    const after=reply.progress(await as(a).get('/study/continuity').set('X-Learning-Child',first.id).expect(200));
    expect(after.open).toHaveLength(0);
    expect(after.recent[0].sessionId).toBe(sessionId);
    const receipt=reply.detail(await as(a).get(detail).set('X-Learning-Child',first.id).expect(200));
    expect(receipt.result).toEqual(result);
    expect(receipt.state.answers).toEqual(answers);
    expect(reply.progress(await as(b).get('/study/continuity').set('X-Learning-Child',sibling.id).expect(200)).recent).toHaveLength(0);
    const unitId = words[0].unitId;
    const paper=reply.packet(await as(a).post('/study/practice').set('X-Learning-Child',first.id)
      .send({mode:'normal',focus:'unitTest',unitId}).expect(201));
    await write(a,{...draft,sessionId:paper.sessionId,route:'normal|'+unitId+'|unitTest|',
      state:{title:paper.title,steps:paper.words.map((_:unknown,word:number)=>({word,retry:false})),answers:[],typed:'h',cursor:0}}).expect(201);
    const copy=reply.detail(await as(b).get('/study/continuity/'+paper.sessionId).set('X-Learning-Child',first.id).expect(200));
    expect(copy.packet.choicePool).toBeUndefined();
    expect(copy.packet.words).toEqual(paper.words);
    for (const word of copy.packet.words) expect(word).toHaveProperty('spelling', '');
    expect(copy.state.typed).toBe('h');
    const devices=reply.devices(await as(a).get('/auth/devices').expect(200)).items;
    expect(devices.map((d:{name:string})=>d.name).sort()).toEqual(['Windows 电脑','iPhone']);
    const old = devices.find(d => !d.current);
    if (!old) throw new Error('Expected the other signed-in device');
    const mint = async (token:string) => (await as(token).get('/children').set('X-Room-Binding','1').expect(200)).headers['x-room-binding'];
    const proof = await mint(b), remaining = await mint(a);
    expect(proof).toMatch(/^[0-9a-f-]{36}\.[0-9a-f]{64}$/);
    expect((await as(a).get('/children').expect(200)).headers['x-room-binding']).toBeUndefined();
    const probe = (key:string) => api.post('/api/auth/room-status').set('Authorization','RoomCheck '+key).send({});
    await as(proof).get('/children').expect(401);
    await probe(proof).expect(201,{active:true});
    await probe(proof.slice(0,-1)+(proof.endsWith('a')?'b':'a')).expect(401);
    await probe(b).expect(401);
    await as(a).post('/auth/devices/'+old.id+'/revoke').send({...credentials,password:'wrong12345678'}).expect(403);
    await as(a).post('/auth/devices/'+old.id+'/revoke').send(credentials).expect(201);
    await probe(proof).expect(401);
    await probe(remaining).expect(201);
    await as(b).get('/children').expect(401);
    await as(a).get('/children').expect(200);
    await as(a).post('/auth/logout').send({}).expect(201);
    await probe(remaining).expect(401);
    await as(a).get('/children').expect(401);
  });

  it('imports validated offline review data once into a separate child, without credits or false study evidence', async()=>{
    const api=request(app.getHttpServer()),db=app.get(PrismaService);
    const credentials={username:'old-'+randomBytes(5).toString('hex'),password:randomBytes(15).toString('hex')};
    const auth=reply.family(await api.post('/api/auth/family/register').send({...credentials,guardianConsent:'children-v1'}).expect(201));
    const post=(path:string)=>api.post('/api'+path).auth(auth.token,{type:'bearer'});
    const sibling=reply.child(await post('/children').send({nickname:'原有档案',grade:1,textbookId:'pep-g1a-v1'}).expect(201));
    const word=await db.word.findFirstOrThrow({where:{retired:false}});
    const child={id:randomUUID(),grade:1,nickname:'原手机',textbookId:'pep-g1a-v1',newWordsPerDay:9,paceWithReviews:true,reviewLimitPerDay:12};
    const row={word,createdAt:new Date(Date.now()-86400000),nextReviewAt:new Date(),box:3};
    const file=makeOfflineArchive(child,[row],[{wordId:word.id,wrongCount:2}]);
    expect(file).toMatchObject({format:'wordquest.review.v2',reviewLimitPerDay:12});
    expect(makeOfflineArchive({...child,reviewLimitPerDay:40},[row],[]).format).toBe('wordquest.review.v1');
    const upload=(data:unknown,password=credentials.password)=>post('/children/offline-import').send({...credentials,password,archive:JSON.stringify(data)});
    await upload(file,'incorrect-phrase').expect(403);
    await upload({...file,points:300}).expect(400);
    await upload({...file,reviewLimitPerDay:13}).expect(400);
    await upload({...file,reviewLimitPerDay:41}).expect(400);
    await upload({...file,grade:8}).expect(400);
    await upload(makeOfflineArchive(child,[row,row],[])).expect(400);
    await upload(makeOfflineArchive(child,[{...row,word:{...word,spelling:word.spelling+'!'}}],[])).expect(400);
    expect(await db.child.count({where:{parentId:auth.user.id}})).toBe(1);
    const first=reply.imported(await upload(file).expect(201));
    expect(first).toMatchObject({count:1,replayed:false});
    const id=first.childId;
    expect(id).not.toEqual(sibling.id);
    await upload(file).expect(201,{...first,replayed:true});
    await upload(makeOfflineArchive({...child,newWordsPerDay:10},[row],[])).expect(409);
    const conflict=await upload(makeOfflineArchive({...child,reviewLimitPerDay:0},[row],[])).expect(409);
    expect(conflict.text).toMatch(/复习上限 12 题.*复习上限 0 题/);
    expect(await db.child.count({where:{parentId:auth.user.id}})).toBe(2);
    expect((await db.parent.findUniqueOrThrow({where:{id:auth.user.id}})).currentChildId).toBe(sibling.id);
    expect(await db.child.findUniqueOrThrow({where:{id}})).toMatchObject({nickname:'原手机',newWordsPerDay:9,paceWithReviews:true,reviewLimitPerDay:12});
    expect(await db.reviewState.findMany({where:{childId:id}})).toMatchObject([{box:3,wordId:word.id}]);
    expect(await db.wrongWord.findMany({where:{childId:id}})).toMatchObject([{wrongCount:2,wordId:word.id}]);
    expect(await db.walletLedger.count({where:{childId:id}})).toBe(0);
    expect(await db.studyAttempt.count({where:{childId:id}})).toBe(0);
    expect(await db.practiceSession.count({where:{childId:id}})).toBe(0);
  });

  it('carries the current vocabulary library within the ordinary request limit, keeping the other family isolated',async()=>{
    const api=request(app.getHttpServer()),db=app.get(PrismaService);
    const credentials={username:'max-'+randomBytes(5).toString('hex'),password:randomBytes(15).toString('hex')};
    const auth=reply.family(await api.post('/api/auth/family/register').send({...credentials,guardianConsent:'children-v1'}).expect(201));
    const words=await db.word.findMany({where:{retired:false},select:{id:true,spelling:true,meaning:true}});
    const child={id:randomUUID(),grade:1,nickname:'完整档案',textbookId:'pep-g1a-v1',newWordsPerDay:30,paceWithReviews:true};
    const createdAt=new Date(Date.now()-86400000),nextReviewAt=new Date(Date.now()+86400000*59);
    const file=makeOfflineArchive(child,words.map(word=>({word,createdAt,nextReviewAt,box:7})),
      words.map(word=>({wordId:word.id,wrongCount:1})));
    expect(file.count).toBeGreaterThan(0);
    const payload={...credentials,archive:JSON.stringify(file)};
    expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThan(100*1024);
    const submit=(token:string)=>api.post('/api/children/offline-import').auth(token,{type:'bearer'}).send(payload);
    const alien=reply.family(await api.post('/api/auth/family/register').send({guardianConsent:'children-v1',...credentials,username:'alt-'+randomBytes(5).toString('hex')}).expect(201));
    await submit(alien.token).expect(403);
    expect(await db.child.count({where:{parentId:alien.user.id}})).toBe(0);
    const {childId}= reply.imported(await submit(auth.token).expect(201));
    expect((await db.parent.findUniqueOrThrow({where:{id:auth.user.id}})).currentChildId).toBe(childId);
    expect(await db.reviewState.count({where:{childId,box:7,intervalDays:60}})).toBe(file.count);
    expect(await db.wrongWord.count({where:{childId,wrongCount:1}})).toBe(file.count);
    expect(await db.walletLedger.count({where:{childId}})).toBe(0);
  },30000);

  it('restores an existing child on a second device with family login', async () => {
    const api = request(app.getHttpServer());
    const original = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const child = reply.child(await api.post('/api/children').auth(original.token, { type: 'bearer' })
      .send({ nickname: '已有档案', grade: 3 }).expect(201));
    const credentials = { username: 'e2e-' + randomBytes(5).toString('hex'), password: randomBytes(16).toString('hex') };
    await api.post('/api/auth/family/bind').auth(original.token, { type: 'bearer' }).send({...credentials,guardianConsent:'children-v1'}).expect(201);
    const migrated = reply.family(await api.post('/api/auth/family/login').send(credentials).expect(201));
    expect(migrated.user.id).toBe(original.user.id);
    const result = reply.children(await api.get('/api/children').auth(migrated.token, { type: 'bearer' }).expect(200));
    expect(result.currentChildId).toBe(child.id);
  });

  it('previews the next Shanghai review day only for the owner and retains the original settlement on replay', async () => {
    const api = request(app.getHttpServer());
    const parent = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const visitor = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const post = (path: string) => api.post('/api' + path).auth(parent.token, { type: 'bearer' });
    const today = (child?: string) => {
      const call = api.get('/api/study/today').auth(parent.token, { type: 'bearer' });
      return (child ? call.set('X-Learning-Child', child) : call).expect(200);
    };
    const own = reply.child(await post('/children').send({ nickname: '日期测试', grade: 2, textbookId: 'original-g2-home-v1' }).expect(201));
    const sibling = reply.child(await post('/children').send({ nickname: '另一个孩子', grade: 2, textbookId: 'original-g2-home-v1' }).expect(201));
    const db = app.get(PrismaService);
    const unitId = 'original-g2-home-v1-garden';
    const words = await db.word.findMany({ where: { unitId, retired: false }, orderBy: { id: 'asc' } });
    expect(words.length).toBeGreaterThanOrEqual(5);
    const day = shanghaiDate();
    const tomorrow = addDays(day, 1);
    const dayAfter = addDays(day, 2);
    const seed = (childId: string, wordId: string, nextReviewAt: string) =>
      db.reviewState.create({ data: { childId, wordId, nextReviewAt: new Date(nextReviewAt) } });
    await seed(own.id, words[0].id, day + 'T23:59:59.999+08:00');
    await seed(own.id, words[1].id, tomorrow + 'T00:00:00.000+08:00');
    await seed(own.id, words[2].id, tomorrow + 'T23:59:59.999+08:00');
    await seed(own.id, words[3].id, dayAfter + 'T00:00:00.000+08:00');
    await seed(sibling.id, words[1].id, dayAfter + 'T00:00:00.000+08:00');
    const retired = await db.word.create({ data: { ...words[0], id: randomUUID(), retired: true } });
    await seed(own.id, retired.id, tomorrow + 'T00:00:00.000+08:00');
    const summary = reply.today(await today(own.id));
    expect(summary).toMatchObject({ day, reviewDue: 1, nextReview: { day: tomorrow, count: 2 } });
    expect(reply.today(await today()).nextReview).toEqual({ day: dayAfter, count: 1 });

    const packet = reply.packet(await post('/study/practice').set('X-Learning-Child', own.id)
      .send({ unitId, wordIds: [words[4].id] }).expect(201));
    const body = {
      sessionId: packet.sessionId,
      answers: [{ wordId: words[4].id, answer: '—' }],
    };
    const issued = reply.score(await post('/study/sessions').send(body).expect(201));
    expect(issued).toMatchObject({ correct: 0, total: 1, day, nextReview: { day: tomorrow, count: 3 } });
    expect(reply.today(await today(own.id)).nextReview).toEqual(issued.nextReview);

    await db.reviewState.updateMany({
      where: { childId: own.id, nextReviewAt: { gte: new Date(tomorrow + 'T00:00:00+08:00') } },
      data: { nextReviewAt: new Date(dayAfter + 'T00:00:00+08:00') },
    });
    expect(reply.today(await today(own.id)).nextReview).toEqual({ day: dayAfter, count: 4 });
    expect(reply.score(await post('/study/sessions').set('X-Learning-Child', sibling.id).send(body).expect(201))).toEqual(issued);
    await api.post('/api/study/sessions').auth(visitor.token, { type: 'bearer' }).send(body).expect(404);
    expect(reply.today(await today()).nextReview).toEqual({ day: dayAfter, count: 1 });
  });

  it('binds observed study time to one child and receipt without minting extra credit on retry', async () => {
    const api = request(app.getHttpServer());
    const parent = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const post = (path: string) => api.post('/api' + path).auth(parent.token, { type: 'bearer' });
    const child = reply.child(await post('/children').send({ nickname: '计时甲', grade: 2 }).expect(201));
    const db = app.get(PrismaService);
    const unitId = 'original-g2-home-v1-garden';
    const word = await db.word.findFirstOrThrow({ where: { unitId, retired: false } });
    const pack = reply.packet(await post('/study/practice').send({ unitId, wordIds: [word.id] }).expect(201));
    const item = pack.words[0];
    const answer = ['spell', 'write', 'context'].includes(item.exercise) ? item.spelling : item.meaning;
    const body = { sessionId: pack.sessionId, answers: [{ wordId: item.id, answer }] };
    const submit = (activeSeconds: number) => post('/study/sessions').send({ ...body, activeSeconds });
    await submit(-1).expect(400);
    await submit(14401).expect(400);
    await submit(2.5).expect(400);
    const started = Date.now() - 30_000;
    await db.practiceSession.update({ where: { id: pack.sessionId }, data: { createdAt: new Date(started) } });
    const result = reply.score(await submit(14400).expect(201));
    expect(result.activeSeconds).toBeGreaterThanOrEqual(30);
    expect(result.activeSeconds).toBeLessThanOrEqual(Math.floor((Date.now() - started) / 1000));
    expect(result.earnedPoints).toBe(10);
    expect(reply.score(await submit(1).expect(201))).toEqual(result);
    const credits = async (id: string) => reply.credits(await api.get('/api/economy/wallet?rewardCursor=0')
      .auth(parent.token, { type: 'bearer' }).set('X-Learning-Child', id).expect(200)).ledger;
    const sibling = reply.child(await post('/children').send({ nickname: '计时乙', grade: 2 }).expect(201));
    expect(await credits(sibling.id)).toEqual([]);
    expect(await credits(child.id)).toMatchObject([
      { eventId: result.eventId, delta: 10, activeSeconds: result.activeSeconds },
    ]);
  });

  it('filters selected practice words before quota and opens subsequent units without a purchase', async () => {
    const api = request(app.getHttpServer());
    const auth = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const post = (path: string) => api.post('/api' + path).auth(auth.token, { type: 'bearer' });
    await post('/children').send({ nickname: '练指定词', grade: 2, newWordsPerDay: 3 }).expect(201);
    const db = app.get(PrismaService);
    const unitId = 'original-g2-home-v1-garden';
    const main = await db.word.findMany({ where: { unitId, retired: false }, orderBy: { id: 'asc' } });
    const [other] = await db.word.findMany({ where: { unitId: 'original-g2-home-v1-snack', retired: false }, take: 1 });
    const requested = [main[1].id, main[3].id, main[5].id];
    const packet = reply.packet(await post('/study/practice')
      .send({ unitId, wordIds: [...requested, other.id, 'unavailable-word', requested[0]] }).expect(201));
    expect(packet.words.map((item: { id: string }) => item.id)).toEqual(requested);
    const unrestricted = reply.packet(await post('/study/practice').send({ unitId }).expect(201));
    expect(unrestricted.words.map((item: { id: string }) => item.id)).toEqual(main.slice(0, 3).map(item => item.id));
    const noWords = reply.packet(await post('/study/practice').send({ unitId, wordIds: [] }).expect(201));
    expect(noWords).toMatchObject({ sessionId: '', words: [] });
    const open = await post('/study/practice').send({ unitId: other.unitId, wordIds: [other.id] }).expect(201);
    expect(reply.packet(open).words).toMatchObject([{ id: other.id }]);
  });

  it('orders new words by textbook, carries the daily goal across units and isolates siblings', async () => {
    const api = request(app.getHttpServer());
    const login = async () => reply.browser(await api.post('/api/auth/browser').send({}).expect(201)).token;
    const token = await login(), stranger = await login();
    const post = (path: string, data: object, status=201) =>
      api.post('/api' + path).auth(token, { type: 'bearer' }).send(data).expect(status);
    const today = async () => reply.today(await api.get('/api/study/today').auth(token, { type: 'bearer' }).expect(200));
    const child = reply.child(await post('/children', { nickname: '果果', grade: 1 }));
    expect(child).toMatchObject({ textbookId: 'pep-g1a-v1', newWordsPerDay: 10 });
    const target = '/children/' + child.id + '/daily-goal';
    for (const bad of [0, 31, -1, 1.5, null]) await post(target,{ newWordsPerDay: bad },400);
    await api.post('/api' + target).auth(stranger,{ type:'bearer' }).send({ newWordsPerDay: 7 }).expect(404);
    await post(target, { newWordsPerDay: 2 });
    const unit = child.textbookId + '-u01';
    const day = await today();
    expect(day.words.map((w: {spelling:string}) => w.spelling)).toEqual(['hello','hi']);
    await post('/study/practice', { focus:'unitTest',unitId:unit },409);
    const first = reply.packet(await post('/study/practice', { focus: 'today' }));
    const saved = reply.score(await post('/study/sessions', { sessionId:first.sessionId,
      answers:first.words.map((w:{id:string;meaning:string}) => ({wordId:w.id,answer:w.meaning})) }));
    expect(saved).toMatchObject({correct:2, introduced:2, nextReview:{day:addDays(day.day,1),count:2}});
    expect(await today()).toMatchObject({introducedToday:2,newRemaining:0,words:[]});
    await post(target,{newWordsPerDay:1});
    expect(await today()).toMatchObject({newRemaining:0,words:[]});
    await post(target,{newWordsPerDay:5});
    const next=reply.packet(await post('/study/practice',{focus:'today'}));
    expect(next.words).toMatchObject([{spelling:'bye'}]);
    await post('/study/sessions',{sessionId:next.sessionId,answers:[{wordId:next.words[0].id,answer:'再见'}]});
    await post(target,{newWordsPerDay:3});
    const nextDay = await today();
    expect(nextDay).toMatchObject({unit:{id:child.textbookId + '-u02'},newBatchSize:0,newRemaining:0,words:[]});
    await post(target,{newWordsPerDay:5});
    const increased = await today();
    if (!increased.unit || !nextDay.unit) throw new Error('Expected the next unit after changing the goal');
    expect(increased.unit.id).toBe(nextDay.unit.id);
    expect(increased.words.map((w:{spelling:string})=>w.spelling)).toEqual(['pencil','book']);
    for (const focus of ['dictation','tiles','learned']) {
      const pack=reply.packet(await post('/study/practice',{mode:'review', focus, unitId:unit}));
      expect(pack.words.map((w:{spelling:string})=>w.spelling)).toEqual(['hello','hi','bye']);
      if (focus!=='learned') expect(pack.words.every((w:{exercise:string})=>w.exercise===focus)).toBe(true);
    }
    const other=reply.child(await post('/children',{nickname:'桔子',grade:1}));
    expect(await today()).toMatchObject({child:{id:other.id},newLimit:10,introducedToday:0});
    expect(reply.packet(await post('/study/practice',{mode:'review',focus:'tiles',unitId:unit})).words).toEqual([]);
    await post('/study/practice',{focus:'unitTest',unitId:unit},409);
    await post('/children/'+child.id+'/current',{});
    expect(await today()).toMatchObject({child:{id:child.id},newLimit:5,introducedToday:3});
  });

  it('disambiguates school prompts in both blind papers without sending the key or alternative terms', async () => {
    const api = request(app.getHttpServer()), db = app.get(PrismaService);
    const token = reply.browser(await api.post('/api/auth/browser').send({}).expect(201)).token;
    const post = (path: string, data: object) =>
      api.post('/api' + path).auth(token, { type: 'bearer' }).send(data).expect(201);
    const child = reply.child(await post('/children', { nickname: '用法', grade: 2, textbookId: 'pep-g2a-start-v1' }));
    const unitId = child.textbookId + '-u01';
    const words = await db.word.findMany({ where: { unitId } });
    const target = words.find(word => word.spelling === 'father')!;
    expect(target.meaning).toBe('爸爸');
    const day7 = new Date(Date.now() - 7.1 * 86_400_000);
    await db.reviewState.createMany({ data: words.map(word => ({
      wordId: word.id, childId: child.id, nextReviewAt: new Date(), createdAt: word.id === target.id ? day7 : new Date(),
    })) });
    for (const query of [{ focus: 'unitTest', unitId }, { mode: 'review', focus: 'recall' }]) {
      const paper = reply.packet(await post('/study/practice', query));
      const question = paper.words.find((word: {id:string}) => word.id === target.id);
      expect(question).toMatchObject({ meaning: '爸爸', usageCue: '比较正式的称呼', spelling: '', example: '', phonetic: '' });
      expect(JSON.stringify(paper)).not.toMatch(/father|\bdad\b|usageContrasts|answerCue|audioUrl|exampleZh|choicePool/i);
      const submission = {
        sessionId: paper.sessionId,
        answers: paper.words.map(({id}: {id:string}) => ({wordId:id, answer:id === target.id ? 'dad' : '—'})),
      };
      const result = reply.score(await post('/study/sessions', submission));
      const mistakes = result.unitTest?.wrongs ?? result.assessmentWrongs;
      if (!mistakes) throw new Error('Missing spelling feedback');
      expect(mistakes.find(item => item.wordId === target.id)).toMatchObject({
        wordId:target.id, userAnswer:'dad', spelling:'father', usageCue:'比较正式的称呼', answerCue:'在家亲昵地叫爸爸',
      });
      expect(result.earnedPoints).toBe(0);
      const retry = reply.packet(await post('/study/practice', { mode: 'review', focus:'rewrite', wordIds:[target.id, target.id, 'missing'] }));
      expect(retry.words).toMatchObject([{id: target.id, spelling:'father', exercise:'write', skill:'spelling', usageCue:'比较正式的称呼'}]);
      expect(retry.assessmentDays).toBeUndefined();
      expect(retry.sessionId).not.toBe(paper.sessionId);
      expect(reply.score(await post('/study/sessions', submission))).toEqual(result);
    }
  });

  it('reserves one blind exam per child/unit and only settles it once, including after reconnect', async () => {
    const api = request(app.getHttpServer()), db=app.get(PrismaService);
    const token = reply.browser(await api.post('/api/auth/browser').send({}).expect(201)).token;
    const post=(path:string, data:object,status=201)=>api.post('/api'+path).auth(token,{type:'bearer'}).send(data).expect(status);
    const child = reply.child(await post('/children',{nickname:'答题',grade:1}));
    const unitId = child.textbookId+'-u01';
    const query={focus:'unitTest',unitId};
    const learn = reply.packet(await post('/study/practice',{focus:'today'}));
    type Entry = {id:string;spelling:string;meaning:string;exercise:string};
    const terms:Entry[]=learn.words;
    await post('/study/sessions',{sessionId:learn.sessionId,answers:terms.map(w=>({
      wordId:w.id,answer:w.exercise==='spell'?w.spelling:w.meaning,
    }))});
    const get=async ()=>reply.packet(await post('/study/practice',query));
    const [a,b]=await Promise.all([get(),get()]);
    expect(a).toEqual(b);
    expect(a.words).toHaveLength(3);
    const textValue: unknown = expect.any(String);
    for (const item of a.words) expect(item).toEqual({
      id:textValue,unitId,meaning:textValue,spelling:'',phonetic:'',example:'',exercise:'write',skill:'spelling',
    });
    const answers=a.words.map((q:Entry,index:number)=>({wordId:q.id,answer:index===0?'skip':terms.find(w=>w.id===q.id)!.spelling}));
    const submit=(data:object[],status=201)=>post('/study/sessions',{sessionId:a.sessionId,answers:data},status);
    await submit(answers.slice(1),400);
    await submit([...answers].reverse(),400);
    await submit(answers.map((answer:object)=>({...answer,assisted:true})),400);
    const before = await db.reviewState.findMany({where:{childId:child.id},orderBy:{wordId:'asc'}});
    const [receipt,replay]=await Promise.all([submit(answers),submit(answers)]);
    expect(reply.score(receipt)).toMatchObject({correct:2,total:3,earnedPoints:0,unitTest:{unitId,wrongs:[{wordId:answers[0].wordId}]}});
    expect(reply.score(replay)).toEqual(reply.score(receipt));
    expect(reply.score(await submit(answers.map((entry:object)=>({...entry,answer:'different'}))))).toEqual({...reply.score(receipt),priorSubmission:true});
    expect(await get()).toMatchObject({sessionId:a.sessionId,words:[],completedTest:reply.score(receipt)});
    expect(await db.practiceSession.count({where:{childId:child.id,mode:'unit-test:'+unitId}})).toBe(1);
    expect(await db.studyAttempt.count({where:{childId:child.id}})).toBe(3);
    expect(await db.reviewState.findMany({where:{childId:child.id},orderBy:{wordId:'asc'}})).toEqual(before);
    const retry=reply.packet(await post('/study/practice',{mode:'review',wordIds:[answers[0].wordId,'unknown',answers[0].wordId]}));
    expect(retry.words).toMatchObject([{id:answers[0].wordId}]);
    const second=reply.child(await post('/children',{nickname:'妹妹',grade:1}));
    await post('/study/practice',query,409);
    expect(reply.packet(await post('/study/practice',{mode:'review',wordIds:[answers[0].wordId]})).words).toEqual([]);
    expect(second.id).not.toBe(child.id);
    const retryOnly = {mode:'review',focus:'rewrite',wordIds:[answers[0].wordId]};
    expect(reply.packet(await post('/study/practice',retryOnly)).words).toEqual([]);
    await post('/study/practice',{...retryOnly,wordIds:[]},400);
    await post('/study/practice',{...retryOnly,mode:'normal'},400);
    const foreign = reply.browser(await api.post('/api/auth/browser').send({}).expect(201)).token;
    await api.post('/api/study/sessions').auth(foreign,{type:'bearer'}).send({sessionId:a.sessionId,answers}).expect(404);
  });

  it('requires the exact verified step for each single-action room activity', async () => {
    const api = request(app.getHttpServer());
    const auth = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const post = (path: string) => api.post('/api' + path).auth(auth.token, { type: 'bearer' });
    const childId = reply.child(await post('/children').send({ nickname: '小屋动作', grade: 2 }).expect(201)).id;
    const submit = (body: object) => post('/study/context-evidence').set('X-Learning-Child', childId).send(body);
    for (const [activity, stepId, other] of [['room-water', 'water', 'share'], ['room-share', 'share', 'water']]) {
      const attempt = {
        childId, activity, attemptId: randomUUID(), version: 1,
        startedAt: Date.now() - 4000, completedAt: Date.now(),
        steps: [{ stepId, firstCorrect: true, assisted: false }],
      };
      await submit({ ...attempt, steps: [] }).expect(400);
      await submit({ ...attempt, steps: [{ ...attempt.steps[0], stepId: other }] }).expect(400);
      await submit(attempt).expect(201).expect({ ok: true });
      await submit(attempt).expect(201).expect({ ok: true });
      await submit({ ...attempt, steps: [{ ...attempt.steps[0], assisted: true }] }).expect(409);
    }
    const count = await app.get(PrismaService).roomContextEvidence.count({ where: { childId } });
    expect(count).toBe(2);
  });

  it('commits a practice one time and rolls back a practice with an invalid final answer', async () => {
    const api = request(app.getHttpServer());
    const auth = reply.family(await api.post('/api/auth/family/register').send({guardianConsent:'children-v1',
      username: 'e2e-' + randomBytes(5).toString('hex'), password: randomBytes(16).toString('hex'),
    }).expect(201));
    const post = (path: string) => api.post('/api' + path).auth(auth.token, { type: 'bearer' });
    const child = reply.child(await post('/children').send({ nickname: '结算测试', grade: 3 }).expect(201));
    const group = reply.packet(await post('/study/practice').send({ mode: 'normal' }).expect(201));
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
    expect(reply.score(submissions[0])).toEqual(reply.score(submissions[1]));
    expect(await db.studyAttempt.count({ where: { childId: child.id } })).toBe(payload.answers.length);
    expect(await db.walletLedger.count({ where: { childId: child.id } })).toBe(1);
    expect(reply.score(submissions[0]).earnedPoints).toBe(payload.answers.length * 10);
    const word = group.words[0];
    await db.reviewState.update({ where: { childId_wordId: { childId: child.id, wordId: word.id } },
      data: { box: 4, nextReviewAt: new Date(), createdAt: new Date(Date.now() - 8 * 86_400_000) } });
    const recall = reply.packet(await post('/study/practice').send({ focus: 'recall' }).expect(201));
    expect(recall.words[0].exercise).toBe('write');
    await post('/study/sessions').send({ sessionId: recall.sessionId, answers: [{ wordId: word.id, answer: word.spelling }] }).expect(201);
    const pending = reply.packet(await post('/study/practice').send({ focus: 'recall' }).expect(201));
    expect(pending.words).toEqual([]);
    const report = reply.report(await api.get('/api/reports/weekly').auth(auth.token, { type: 'bearer' }).expect(200));
    expect(report.delayedRecall).toEqual({ total: 1, correct: 1, accuracy: 100 });
  });

  it('records a reading fallback separately from listening and preserves first-answer evidence', async () => {
    const api = request(app.getHttpServer());
    const auth = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const post = (path: string) => api.post('/api' + path).auth(auth.token, { type: 'bearer' });
    const child = reply.child(await post('/children').send({
      nickname: '离线听力', grade: 2, textbookId: 'original-g2-home-v1',
    }).expect(201));
    const packet = reply.packet(await post('/study/practice').send({ unitId: 'original-g2-home-v1-garden' }).expect(201));
    type Word = { id: string; meaning: string; spelling: string; exercise: string };
    const words = packet.words as Word[];
    const listening = words.find(word => word.exercise === 'listen')!;
    expect(listening).toBeDefined();
    const answers = words.map(word => ({
      wordId: word.id,
      answer: ['write', 'spell', 'context'].includes(word.exercise) ? word.spelling : word.meaning,
      ...(word.id === listening.id ? { readingFallback: true } : {}),
    }));
    const payload = { sessionId: packet.sessionId, answers };
    const result = reply.score(await post('/study/sessions').send(payload).expect(201));
    expect(result.correct).toBe(words.length);
    expect(result.independentCorrect).toBeLessThan(result.correct);
    await post('/study/sessions').send(payload).expect(201).expect(result);

    const db = app.get(PrismaService);
    const attempts = await db.studyAttempt.findMany({ where: { childId: child.id, wordId: listening.id } });
    expect(attempts).toEqual([expect.objectContaining({ skill: 'meaning', exercise: 'listen', readingFallback: true, assisted: true })]);
    expect(await db.wordSkillState.findMany({ where: { childId: child.id, wordId: listening.id } }))
      .toEqual([expect.objectContaining({ skill: 'meaning', independentStreak: 0 })]);
  });

  it('breaks a repeated listening miss, preserves the mistake and scopes the pivot to the same child', async () => {
    const api = request(app.getHttpServer()), db = app.get(PrismaService);
    const token = reply.browser(await api.post('/api/auth/browser').send({}).expect(201)).token;
    const post = (path: string, data: object) =>
      api.post('/api' + path).auth(token, { type: 'bearer' }).send(data).expect(201);
    const first = reply.child(await post('/children', { nickname: '小青', grade: 1 }));
    type Entry = { id: string; exercise: string; meaning: string; spelling: string };
    const failOne = async () => {
      const pack = reply.packet(await post('/study/practice', { focus: 'today' }));
      const word = (pack.words as Entry[]).find(item => item.exercise === 'listen')!;
      const answers = (pack.words as Entry[]).map(item => ({
        wordId: item.id, answer: item.id === word.id ? '—' : item.exercise === 'spell' ? item.spelling : item.meaning,
      }));
      reply.score(await post('/study/sessions', { sessionId: pack.sessionId, answers }));
      return word.id;
    };
    const wordId = await failOne();
    const next = async (childId: string) => {
      const where = { childId, wordId };
      await db.reviewState.updateMany({ where, data: { nextReviewAt: new Date(0) } });
      await db.wordSkillState.updateMany({ where, data: { dueAt: new Date(0) } });
      const task = reply.packet(await post('/study/practice', { focus: 'today', mode: 'review', wordIds: [wordId] }));
      expect(task.words).toHaveLength(1);
      return task;
    };
    const second = await next(first.id);
    expect(second.words[0].exercise).toBe('listen');
    reply.score(await post('/study/sessions', { sessionId: second.sessionId, answers: [{ wordId, answer: '—' }] }));
    const other = reply.child(await post('/children', { nickname: '小雨', grade: 1 }));
    expect(await failOne()).toBe(wordId);
    expect((await next(other.id)).words[0].exercise).toBe('listen');
    await post('/children/' + first.id + '/current', {});
    // A non-credit duplicate and a memory assessment are not scheduled practice.
    await db.studyAttempt.createMany({ data: [true, false].map(diagnosticOnly => ({
      id: randomUUID(), childId: first.id, wordId, correct: true, day: '2026-01-01',
      skill: 'spelling', exercise: 'write', diagnosticOnly, recallAssessment: !diagnosticOnly,
    })) });
    const varied = await next(first.id);
    expect(varied.words[0].exercise).toBe('read');
    reply.score(await post('/study/sessions', { sessionId: varied.sessionId, answers: [{ wordId, answer: varied.words[0].meaning }] }));
    expect((await next(first.id)).words[0].exercise).toBe('listen');
    expect(await db.wordSkillState.findFirst({ where: { childId: first.id, wordId, skill: 'listening' } }))
      .toMatchObject({ lastError: 'skipped', independentStreak: 0, attempts: 2 });
  });

  it('grades the junior science cloze in its own skill without revealing its target', async () => {
    const api = request(app.getHttpServer());
    const auth = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const post = (path: string) => api.post('/api' + path).auth(auth.token, { type: 'bearer' });
    const child = reply.child(await post('/children').send({
      nickname: '科学小组', grade: 7, textbookId: 'original-g7-science-v1',
    }).expect(201));
    const packet = reply.packet(await post('/study/practice').send({ unitId: 'original-g7-science-v1-observe' }).expect(201));
    type Word = { id: string; meaning: string; spelling: string; exercise: string; contextPrompt?: string; skill?: string };
    const words = packet.words as Word[];
    const question = words.find(word => word.exercise === 'context')!;
    const blank: unknown = expect.stringContaining('_____');
    expect(question).toMatchObject({ skill: 'context', contextPrompt: blank });
    expect(question.contextPrompt?.toLowerCase()).not.toContain(question.spelling.toLowerCase());
    await post('/study/sessions').send({
      sessionId: packet.sessionId,
      answers: words.map(word => ({
        wordId: word.id,
        answer: word.id === question.id ? question.spelling + 's' :
          ['write', 'spell', 'context'].includes(word.exercise) ? word.spelling : word.meaning,
      })),
    }).expect(201);
    const db = app.get(PrismaService);
    expect(await db.studyAttempt.findFirst({ where: { childId: child.id, wordId: question.id } }))
      .toMatchObject({ exercise: 'context', skill: 'context', correct: false, errorKind: 'word-form' });
  });

  it('opens fixed assessment windows and excludes the prior day’s exposure from clean samples', async () => {
    const api = request(app.getHttpServer());
    const auth = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const post = (path: string) => api.post('/api' + path).auth(auth.token, { type: 'bearer' });
    const child = reply.child(await post('/children').send({ nickname: '小测窗口', grade: 3 }).expect(201));
    const packet = reply.packet(await post('/study/practice').send({}).expect(201));
    type Word = { id: string; meaning: string; spelling: string; exercise: string };
    const words = packet.words as Word[];
    await post('/study/sessions').send({
      sessionId: packet.sessionId, answers: words.map(word => ({
        wordId: word.id,
        answer: ['write', 'spell', 'context'].includes(word.exercise) ? word.spelling : word.meaning,
      })),
    }).expect(201);
    const db = app.get(PrismaService);
    const day = 86_400_000;
    const now = Date.now();
    // Move issued-card evidence together with this synthetic history.
    await db.wordExposure.updateMany({where:{childId:child.id},data:{issuedAt:new Date(now-4*day)}});
    for (const [index, old] of [8, 31, 10, 6].entries()) {
      await db.reviewState.update({
        where: { childId_wordId: { childId: child.id, wordId: words[index].id } },
        data: { createdAt: new Date(now - old * day), lastStudiedAt: new Date(now - (index === 0 ? day / 3 : 3 * day)) },
      });
    }
    const day7 = reply.packet(await post('/study/practice').send({ focus: 'recall' }).expect(201));
    const day30 = reply.packet(await post('/study/practice').send({ focus: 'recall30' }).expect(201));
    expect(day7).toMatchObject({ assessmentDays: 7, words: [{ id: words[0].id }] });
    expect(day30).toMatchObject({ assessmentDays: 30, words: [{ id: words[1].id }] });
    for (const assessment of [day7, day30]) {
      const [question] = assessment.words as Word[];
      expect(question).toMatchObject({ spelling: '', phonetic: '', example: '' });
      expect(question).not.toHaveProperty('audioUrl');
      expect(question).not.toHaveProperty('contextPrompt');
      const answer = words.find(w => w.id === question.id)!.spelling;
      await post('/study/sessions').send({
        sessionId: assessment.sessionId, answers: [{ wordId: question.id, answer }],
      }).expect(201);
    }
    const report = reply.report(await api.get('/api/reports/weekly').auth(auth.token, { type: 'bearer' }).expect(200));
    expect(report.recallWindows).toEqual([
      expect.objectContaining({ days: 7, tested: 1, recentExposure: 1, cleanSample: 0 }),
      expect.objectContaining({ days: 30, tested: 1, recentExposure: 0, cleanSample: 1, cleanCorrect: 1 }),
    ]);
    expect(await db.studyAttempt.count({ where: { childId: child.id, assessmentDays: 30 } })).toBe(1);
    expect(report.recallWindows[0]).toMatchObject({pending:0,missed:1});
    expect(report.recallWindows[1]).toMatchObject({withoutEarlierTest:1,withoutEarlierCorrect:1});
    expect(report.recallPace).toEqual({tested:1,correct:1,shortenHardWords:false});
    await db.reviewState.update({where:{childId_wordId:{childId:child.id,wordId:words[1].id}},
      data:{recallAssessedAt:new Date(now - 23*day)}});
    await db.reviewState.update({where:{childId_wordId:{childId:child.id,wordId:words[3].id}},
      data:{createdAt:new Date(now - 7.5*day)}});
    const later = reply.report(await api.get('/api/reports/weekly').auth(auth.token,{type:'bearer'}).expect(200));
    expect(later.recallWindows[1]).toMatchObject({withoutEarlierTest:0,cleanSample:1});
    expect(later.recallWindows[0]).toMatchObject({pending:1,missed:1});
    const window = later.recallWindows[0];
    if (!('nextClose' in window) || !window.nextClose) throw new Error('Missing closing date for active recall');
    expect(Date.parse(window.nextClose)).toBe(now + 1.5*day);
  });

  it('keeps room lesson evidence separate and reconciles identical replays only for the same child', async () => {
    const api = request(app.getHttpServer());
    const parent = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const visitor = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const post = (path: string, token = parent.token) => api.post('/api' + path).auth(token, { type: 'bearer' });
    const child = reply.child(await post('/children').send({ nickname: '小小花园', grade: 2 }).expect(201));
    const attempt = {
      childId: child.id, attemptId: randomUUID(), activity: 'garden-transfer', version: 1,
      startedAt: Date.now() - 40_000, completedAt: Date.now(),
      steps: [
        { stepId: 'transfer-water', firstCorrect: true, assisted: false },
        { stepId: 'transfer-put', firstCorrect: false, assisted: true },
      ],
    };
    await post('/study/context-evidence', visitor.token).send(attempt).expect(404);
    await post('/study/context-evidence').send(attempt).expect(201).expect({ ok: true });
    await post('/study/context-evidence').send(attempt).expect(201).expect({ ok: true });
    await post('/study/context-evidence').send({ ...attempt, completedAt: attempt.completedAt - 500 }).expect(409);
    const report = reply.report(await api.get('/api/reports/weekly').auth(parent.token, { type: 'bearer' }).expect(200));
    expect(report.contextEvidence).toEqual([
      { activity: 'garden-transfer', completed: 1, steps: 2, independentCorrect: 1, assisted: 1 },
    ]);
    expect(await app.get(PrismaService).wordSkillState.count({ where: { childId: child.id } })).toBe(0);
  });

  it('verifies the original sibling header and preserves exact room-evidence rejection contracts', async () => {
    const api = request(app.getHttpServer());
    const parent = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const visitor = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const post = (path: string, token = parent.token) => api.post('/api' + path).auth(token, { type: 'bearer' });
    const first = reply.child(await post('/children').send({ nickname: '先做任务的孩子', grade: 2 }).expect(201));
    const second = reply.child(await post('/children').send({ nickname: '后来切换的孩子', grade: 7 }).expect(201));
    const attempt = {
      childId: first.id, attemptId: randomUUID(), activity: 'garden-transfer', version: 1,
      startedAt: Date.now() - 40_000, completedAt: Date.now(),
      steps: [
        { stepId: 'transfer-water', firstCorrect: true, assisted: false },
        { stepId: 'transfer-put', firstCorrect: true, assisted: false },
      ],
    };
    const path = '/study/context-evidence';
    const original = () => post(path).set('X-Learning-Child', first.id);
    expect(reply.error(await post(path).send(attempt).expect(404)).message).toBe('找不到对应的小屋学习档案');
    expect(reply.error(await post(path, visitor.token).set('X-Learning-Child', first.id).send(attempt).expect(404)).message).toBe('找不到这个孩子档案');
    await original().send(attempt).expect(201).expect({ ok: true });
    expect(reply.error(await original().send({ ...attempt, completedAt: attempt.completedAt - 500 }).expect(409)).message)
      .toBe('此小屋任务已经保存了另一份记录');
    expect(reply.error(await original().send({ ...attempt, attemptId: randomUUID(), steps: [attempt.steps[1], attempt.steps[0]] }).expect(400)).message)
      .toBe('小屋任务记录不完整或时间无效');
    expect(reply.validation(await original().send({ ...attempt, attemptId: 'invalid' }).expect(400)).message)
      .toContain('attemptId must be a UUID');
    expect(await app.get(PrismaService).roomContextEvidence.count({ where: { childId: first.id } })).toBe(1);
    expect(await app.get(PrismaService).roomContextEvidence.count({ where: { childId: second.id } })).toBe(0);
  });

  type PracticeQuestion = { id: string; meaning: string; spelling: string; exercise: string };
  const garden = 'original-g2-home-v1-garden';
  const grade = (question: PracticeQuestion) => ({
    wordId: question.id,
    answer: ['spell', 'write', 'context'].includes(question.exercise) ? question.spelling : question.meaning,
  });

  async function lessonFamily(goal = 3) {
    const api = request(app.getHttpServer());
    const auth = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const post = (path: string) => api.post('/api' + path).auth(auth.token, { type: 'bearer' });
    const get = (path: string) => api.get('/api' + path).auth(auth.token, { type: 'bearer' });
    const child = reply.child(await post('/children').send({
      nickname: '学习测试', grade: 2, textbookId: 'original-g2-home-v1', newWordsPerDay: goal,
    }).expect(201));
    const start = async (data: { mode?: string; focus?: string; unitId?: string; wordIds?: string[] } = { unitId: garden }) =>
      reply.packet(await post('/study/practice').send(data).expect(201)) as { sessionId: string; words: PracticeQuestion[]; assessmentDays?: number };
    return { post, get, child, start, db: app.get(PrismaService) };
  }

  it('keeps the first response breakdown, later production and family practice tied to the same child', async () => {
    const { post, start, get, child, db } = await lessonFamily(5);
    const packet = await start();
    const answers = packet.words.map((word, i) => ({
      ...grade(word),
      ...(i === 0 ? { readingFallback: true } : {}),
      ...(i === 2 ? { assisted: true } : {}),
      ...(i === 4 ? { answer: '—' } : {}),
    }));
    const saved = reply.score(await post('/study/sessions').send({ sessionId: packet.sessionId, answers }).expect(201));
    expect(saved).toMatchObject({ correct: 4, choiceCorrect: 2, independentCorrect: 0, hintedCorrect: 1, fallbackCorrect: 1 });
    const weekly = reply.report(await get('/reports/weekly').expect(200));
    expect(weekly.firstAttempts).toEqual({ independent: 0, choice: 2, hint: 1, reading: 1, missed: 1, unknown: 0 });
    expect(weekly.familyPractice).toHaveLength(3);
    const missed = packet.words[4];
    if (!weekly.familyPractice) throw new Error('Missing family practice recommendation');
    expect(weekly.familyPractice[0]).toMatchObject({ id: missed.id, reason: '这周答错过' });
    const practice = await start({ mode: 'review', focus: 'dictation', unitId: garden, wordIds: [missed.id] });
    await post('/study/sessions').send({ sessionId: practice.sessionId, answers: [{ wordId: missed.id, answer: missed.spelling }] }).expect(201);
    const later = reply.report(await get('/reports/weekly').expect(200));
    expect(later.firstAttempts).toMatchObject({ independent: 1, missed: 1 });
    if (!later.familyPractice) throw new Error('Missing updated family practice recommendations');
    expect(later.familyPractice.map(item => item.id)).not.toContain(missed.id);
    expect(later.wrongTop[0].spelling).toBe(missed.spelling);
    await db.studyAttempt.updateMany({ where: { childId: child.id, wordId: packet.words[1].id }, data: { answerSupport: null } });
    expect(reply.report(await get('/reports/weekly').expect(200)).firstAttempts).toMatchObject({ unknown: 1 });
    const sibling = reply.child(await post('/children').send({ nickname: '家人', grade: 2 }).expect(201));
    expect(reply.report(await get('/reports/weekly').set('X-Learning-Child', sibling.id).expect(200))).toMatchObject({
      familyPractice: [], studiedCount: 0, firstAttempts: { independent: 0, choice: 0 },
    });
  });

  it('seals the delayed paper and returns corrections after grading without changing practice or points', async () => {
    const { post, start, get, db, child } = await lessonFamily(1);
    const packet = await start();
    const word = packet.words[0];
    await post('/study/sessions').send({ sessionId: packet.sessionId, answers: packet.words.map(grade) }).expect(201);
    await db.reviewState.updateMany({ where: { childId: child.id }, data: { createdAt: new Date(Date.now() - 7.5 * 86_400_000) } });
    const paper = await start({ focus: 'recall' });
    expect(paper.words[0]).toMatchObject({ spelling: '', phonetic: '', example: '' });
    const payload = { sessionId: paper.sessionId, answers: [{ wordId: word.id, answer: 'unknown' }] };
    const score = reply.score(await post('/study/sessions').send(payload).expect(201));
    expect(score).toMatchObject({ correct: 0, earnedPoints: 0, assessmentWrongs: [
      { spelling: word.spelling, meaning: word.meaning, userAnswer: 'unknown' },
    ] });
    await post('/study/sessions').send(payload).expect(201).expect(score);
    expect(reply.report(await get('/reports/weekly').expect(200))).toMatchObject({ studiedCount: 1, accuracy: 100, wrongTop: [] });
    expect(await db.walletLedger.count({ where: { childId: child.id } })).toBe(1);
  });

  it('batches first exposures without changing a daily goal, unit order or the three-word due route', async () => {
    const { post, get, child, start, db } = await lessonFamily(30);
    await db.child.update({ where: { id: child.id }, data: { grade: 7, textbookId: 'pep-g7a-v1', reviewLimitPerDay: 4 } });
    const plan = reply.today(await get('/study/today').expect(200));
    expect(plan).toMatchObject({ newRemaining:30, newBatchSize:10, reviewBacklog:0 });
    const paper = await start({ focus:'today', mode:'normal' });
    expect(paper.words).toHaveLength(10);
    const ids = paper.words.map(word => word.id);
    expect(ids).toEqual(plan.words.slice(0,10).map(word => word.id));
    await post('/study/sessions').send({ sessionId:paper.sessionId, answers:paper.words.map(grade) }).expect(201);
    await db.reviewState.updateMany({ where:{childId:child.id}, data:{nextReviewAt:new Date(Date.now()-60_000)} });
    expect(reply.today(await get('/study/today').expect(200))).toMatchObject({reviewDue:4,reviewBacklog:6,newRemaining:20});
    const review = await start({ focus:'today', mode:'review' });
    expect(review.words).toHaveLength(3);
    expect(review.words.every(word => ids.includes(word.id))).toBeTruthy();
    const fresh = await start({ focus:'today', mode:'normal' });
    expect(fresh.words.map(word => word.id)).toEqual(plan.words.slice(10,20).map(word => word.id));
  });

  it('paces the daily shortcut per child without discarding open rounds, explicit unit practice or points', async () => {
    const { post, get, child, start, db } = await lessonFamily(30);
    const childId = child.id;
    const target = '/children/' + childId + '/daily-goal';
    await db.child.update({ where: { id: childId }, data: { grade: 7, textbookId: 'pep-g7a-v1' } });
    for (const value of ['false', 'true', null, 1]) {
      await post(target).send({ newWordsPerDay: 30, paceWithReviews: value }).expect(400);
    }
    const today = async () => reply.today(await get('/study/today').expect(200));
    const before = await today();
    expect(before).toMatchObject({ suggestedNew: 30, newRemaining: 30, child: { paceWithReviews: false } });
    const startedBeforeChange = await start({ focus:'today', mode:'normal' });
    expect(startedBeforeChange.words).toHaveLength(10);
    const nextDay = new Date(addDays(shanghaiDate(), 1) + 'T00:00:00+08:00');
    const createdAt = new Date(addDays(shanghaiDate(), -2) + 'T13:00:00+08:00');
    const after = new Date(addDays(shanghaiDate(), 2) + 'T00:00:00+08:00');
    // The first and last millisecond of tomorrow count, the day after does not.
    const old = await db.word.findMany({ where: { unitId: { startsWith: 'pep-g7b-v1-' } }, take: 39 });
    expect(old).toHaveLength(39);
    await db.reviewState.createMany({ data: old.map(({ id }, i) => ({
      childId, wordId: id, createdAt,
      nextReviewAt: i < 3 ? new Date(+nextDay-1) : i === 38 ? after : i === 37 ? new Date(+after-1) : nextDay,
    })) });
    await post(target).send({ newWordsPerDay:30, paceWithReviews:true }).expect(201);
    // A client predating this feature may edit the number only.
    expect(reply.goal(await post(target).send({ newWordsPerDay:28 }).expect(201)).paceWithReviews).toBe(true);
    const parentReport = reply.report(await get('/reports/weekly').expect(200));
    expect(parentReport.recallCoverage).toEqual({ eligible:0, assessed:0 });
    expect(parentReport.reviewLoad).toMatchObject({
      capacity: 2, due: 3, reviewed: 0, scheduledTomorrow: 35, introduced: 0, reviewLimit: 40,
    });
    expect(await today()).toMatchObject({ reviewDue: 3, newRemaining: 28, suggestedNew: 2, newBatchSize: 2 });
    const daily = await start({ focus:'today', mode:'normal' });
    expect(daily.words.map(w => w.id)).toEqual(startedBeforeChange.words.slice(0, 2).map(w => w.id));
    const payload = { sessionId: startedBeforeChange.sessionId, answers: startedBeforeChange.words.map(grade) };
    const result = reply.score(await post('/study/sessions').send(payload).expect(201));
    expect(result).toMatchObject({ introduced: 10, correct:10, learned:10 });
    await post('/study/sessions').send(payload).expect(201).expect(result);
    expect(await db.walletLedger.count({where:{childId}})).toBe(1);
    expect(await today()).toMatchObject({ suggestedNew:10, newRemaining:18, newBatchSize:0, reviewDue:3 });
    expect(reply.report(await get('/reports/weekly').expect(200)).reviewLoad).toMatchObject({
      introduced:10, scheduledTomorrow:45, capacity:2,
    });
    if (!before.unit) throw new Error('Expected an active unit');
    const nextUnit = await start({ unitId: before.unit.id, focus: 'units' });
    expect(nextUnit.words.length).toBeGreaterThan(0);
    expect(nextUnit.words[0].id).toBe(before.words[10].id);
    const second = reply.child(await post('/children').send({ grade:7,nickname:'同家庭另一个孩子',newWordsPerDay:30 }).expect(201));
    expect(await today()).toMatchObject({ child:{id:second.id, paceWithReviews:false}, reviewDue:0, suggestedNew:30 });
    expect(reply.report(await get('/reports/weekly').expect(200)).reviewLoad).toMatchObject({ due:0, scheduledTomorrow:0 });
    await post('/children/' + childId + '/current').send({}).expect(201);
    expect(await today()).toMatchObject({ child:{id:childId,paceWithReviews:true}, newBatchSize:0 });
    await post(target).send({newWordsPerDay:28,paceWithReviews:false}).expect(201);
    expect(await today()).toMatchObject({ suggestedNew:28, newRemaining:18, newBatchSize:10 });
  });

  it('does not roll back an edit from a second parent device, even when the first reply was lost', async () => {
    const { post, get, child } = await lessonFamily(10);
    const target = '/children/' + child.id + '/daily-goal';
    const initial = { expectedNewWordsPerDay:10, expectedPaceWithReviews:false };
    await post(target).send({ newWordsPerDay: 15, expectedPaceWithReviews:false }).expect(400);
    await post(target).send({ newWordsPerDay: 15, expectedNewWordsPerDay:10 }).expect(400);
    const change = { ...initial, newWordsPerDay:15 };
    const first = reply.goal(await post(target).send(change).expect(201));
    expect(first).toMatchObject({ newWordsPerDay:15, paceWithReviews:false });
    await post(target).send(change).expect(201).expect(first);
    await post(target).send({ ...initial, newWordsPerDay:10, paceWithReviews:true }).expect(409);
    expect(reply.today(await get('/study/today').expect(200)).child).toMatchObject({newWordsPerDay:15,paceWithReviews:false});
    const fresh = { ...initial, expectedNewWordsPerDay:15 };
    await post(target).send({ ...fresh, newWordsPerDay:15, paceWithReviews:true }).expect(201);
    await post(target).send({ ...fresh, newWordsPerDay:12 }).expect(409);
    expect(reply.today(await get('/study/today').expect(200)).child).toMatchObject({newWordsPerDay:15,paceWithReviews:true});
  });

  it('limits reminder batches to operations and keeps both family preview routes read-only', async () => {
    const api = request(app.getHttpServer());
    const { get, post, db } = await lessonFamily();
    const setting = reply.reminder(await post('/reminders/accept').send({}).expect(201));
    expect(setting).toMatchObject({ accepted: true, enabled: true, lastSentDay: null });
    const keys = ['WECHAT_APPID', 'WECHAT_SECRET', 'WECHAT_SUBSCRIBE_TEMPLATE_ID', 'WECHAT_DEV_LOGIN'];
    const previous = keys.map(key => process.env[key]);
    const reminders=app.get(RemindersService);
    const runAt=reminders.runDailyCheck.bind(reminders);
    const clock=jest.spyOn(reminders,'runDailyCheck').mockImplementation(()=>runAt(()=>new Date(shanghaiDate()+'T20:10:00+08:00')));
    const urlOf = (input: RequestInfo | URL) => input instanceof Request ? input.url : input.toString();
    const send = jest.spyOn(globalThis, 'fetch').mockImplementation(input => {
      if (urlOf(input).includes('/cgi-bin/token?')) return Promise.resolve(Response.json({ access_token: 'fixture' }));
      if (urlOf(input).includes('/message/subscribe/send?')) return Promise.resolve(Response.json({ errcode: 0 }));
      return Promise.reject(new Error('Unexpected external request'));
    });
    try {
      const [ops, staff] = await Promise.all(DEV_ADMIN_CREDENTIALS.slice(0, 2).map(async ({username, password}) =>
        reply.admin(await api.post('/api/admin/auth/login').send({ username, password }).expect(201)).token));
      const path = '/api/reminders/run-check';
      const run = () => api.post(path).auth(ops, { type: 'bearer' }).expect(201);
      await api.post(path).expect(401);
      await post('/reminders/run-check').send({}).expect(401);
      await api.post(path).auth(staff, { type: 'bearer' }).expect(403);
      expect(reply.batch(await run())).toMatchObject({ sent: 0, mock: 1 });
      Object.assign(process.env, { WECHAT_APPID:'fixture', WECHAT_SECRET:'fixture',
        WECHAT_SUBSCRIBE_TEMPLATE_ID:'fixture', WECHAT_DEV_LOGIN:'0' });
      let parentId = '';
      for (const endpoint of ['preview', 'mock-send']) {
        const result = reply.preview(await post('/reminders/' + endpoint).send({}).expect(201));
        parentId = result.parentId;
        const reason: unknown = expect.stringContaining('仅预览，未发送');
        expect(result).toMatchObject({ status: 'mock', reason });
      }
      expect(send).not.toHaveBeenCalled();
      expect(reply.reminder(await get('/reminders/status').expect(200))).toMatchObject({
        lastSentDay: null, lastSentAt: null, accepted: true,
      });
      // Move this browser fixture to an opted-in synthetic WeChat family.
      await db.parent.update({ where:{id:parentId}, data:{
        openid:'test-' + randomUUID(),
        wechatConsent:{create:{version:'children-v1',acceptedAt:new Date()}},
      } });
      const batches = await Promise.all([run(), run()]);
      expect(batches.reduce((sum,r) => sum + reply.batch(r).sent, 0)).toBe(1);
      expect(reply.batch(await run())).toMatchObject({ sent: 0 });
      expect(send.mock.calls.filter(([url]) => urlOf(url).includes('/subscribe/send?'))).toHaveLength(1);
      expect(await db.reminderSetting.findUnique({where:{parentId}})).toMatchObject({
        accepted: false, lastSentDay: shanghaiDate(),
      });
      expect(await db.reminderLog.count({where:{parentId,status:'sent'}})).toBe(1);
    } finally {
      clock.mockRestore();send.mockRestore();
      keys.forEach((key, index) => {
        const value = previous[index];
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      });
    }
  });

  it('keeps correct and guided new words out of mistakes while allowing optional unit practice', async () => {
    const { get, post, start, child, db } = await lessonFamily(3);
    const initial = await start();
    const packet = { sessionId: initial.sessionId, answers: initial.words.map(grade) };
    const result = reply.score(await post('/study/sessions').send(packet).expect(201));
    expect(reply.wrongWords(await get('/wrong-words').expect(200)).items).toHaveLength(0);
    expect(result).toMatchObject({ correct: 3, introduced: 3, practicedReviews: 0, retryWords: 0, earnedPoints: 30 });
    expect(await db.wrongWord.count({ where: { childId: child.id } })).toBe(0);
    expect(await db.reviewState.count({ where: { childId: child.id } })).toBe(3);
    const review = reply.review(await get('/study/review').expect(200));
    expect(review).toMatchObject({ totalWrong: 0, words: [] });
    expect(review.optionalWords).toHaveLength(3);
    expect((await start({ mode: 'review', focus: 'mistakes' })).words).toHaveLength(0);
    expect((await start({ mode: 'review', unitId: garden })).words).toHaveLength(3);
    // Old versions inserted one mistake for every new word, even a correct one.
    await db.wrongWord.create({ data: { childId: child.id, wordId: initial.words[0].id, wrongCount: 1 } });
    expect(reply.wrongWords(await get('/wrong-words').expect(200)).items).toEqual([]);
    const repeat = await start({ mode: 'review', wordIds: [initial.words[0].id] });
    const missed = { sessionId: repeat.sessionId, answers: [{ wordId: repeat.words[0].id, answer: '—' }] };
    const saved = reply.score(await post('/study/sessions').send(missed).expect(201));
    await post('/study/sessions').send(missed).expect(201).expect(saved);
    expect(saved).toMatchObject({ correct: 0, introduced: 0, practicedReviews: 1, retryWords: 1, earnedPoints: 0 });
    expect(reply.wrongWords(await get('/wrong-words').expect(200)).items)
      .toEqual([expect.objectContaining({ id: initial.words[0].id, wrongCount: 1 })]);
  });

  it('separates a scheduled review from the mistake-only route and counts attempts separately from points', async () => {
    const { get, post, start, child, db } = await lessonFamily(3);
    const initial = await start();
    const [miss, due] = initial.words;
    const answers = initial.words.map(grade);
    answers[0].answer = '—';
    const result = reply.score(await post('/study/sessions').send({ sessionId: initial.sessionId, answers }).expect(201));
    expect(result).toMatchObject({ introduced: 3, practicedReviews: 0, learned: 2, correct: 2, earnedPoints: 20, retryWords: 1 });
    await db.reviewState.update({ where: { childId_wordId: { childId: child.id, wordId: due.id } }, data: { nextReviewAt: new Date(0) } });
    const notebook = reply.wrongWords(await get('/wrong-words').expect(200)).items;
    expect(notebook).toEqual([expect.objectContaining({ id: miss.id, wrongCount: 1 })]);
    const review = reply.review(await get('/study/review').expect(200));
    expect(review.words.map(word => word.id)).toEqual([due.id]);
    expect(review.totalWrong).toBe(1);
    expect((await start({ mode: 'review', focus: 'mistakes' })).words.map(word => word.id)).toEqual([miss.id]);
    expect((await start({ mode: 'review', focus: 'today' })).words.map(word => word.id)).toEqual([due.id]);
    expect((await start({ mode: 'review', unitId: garden })).words.map(word => word.id)).toEqual([due.id, miss.id, initial.words[2].id]);
    const sibling = reply.child(await post('/children').send({ nickname: '新档案', grade: 2 }).expect(201));
    expect(sibling.id).not.toBe(child.id);
    expect(reply.review(await get('/study/review').expect(200))).toMatchObject({ totalWrong: 0, words: [], optionalWords: [] });
    expect((await start({ mode: 'review', focus: 'mistakes' })).words).toHaveLength(0);
  });

  it('keeps an arriving review request on one Shanghai date and offers a capped due-only practice', async () => {
    jest.useFakeTimers({
      doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    try {
      const midnight = new Date('2023-12-31T16:00:00.000Z');
      const before = new Date(midnight.getTime() - 1);
      jest.setSystemTime(before);
      const { get, post, child, db } = await lessonFamily();
      const [old, early, late, further, recall, recall30] = await db.word.findMany({
        where: { unitId: garden, retired: false }, orderBy: { id: 'asc' }, take: 6,
      });
      await db.child.update({ where: { id: child.id }, data: { reviewLimitPerDay: 2 } });
      const originalLesson = new Date('2023-10-01T16:00:00.000Z');
      await db.reviewState.createMany({ data: [
        { childId: child.id, wordId: old.id, createdAt: originalLesson, nextReviewAt: before },
        { childId: child.id, wordId: early.id, createdAt: originalLesson, nextReviewAt: midnight },
        { childId: child.id, wordId: late.id, createdAt: originalLesson, nextReviewAt: new Date('2024-01-01T15:59:59.999Z') },
        { childId: child.id, wordId: further.id, createdAt: originalLesson, nextReviewAt: new Date('2024-01-01T16:00:00.000Z') },
        { childId: child.id, wordId: recall.id, createdAt: new Date('2023-12-24T16:00:00.000Z'), nextReviewAt: new Date('2024-01-05T16:00:00.000Z') },
        { childId: child.id, wordId: recall30.id, createdAt: new Date('2023-12-01T16:00:00.000Z'), nextReviewAt: new Date('2024-01-05T16:00:00.000Z') },
      ] });
      await db.studyAttempt.create({ data: { id: randomUUID(), childId: child.id, wordId: old.id, day: '2023-12-31', correct: true, review: true, createdAt: before } });
      const sibling = reply.child(await post('/children').send({ nickname: '另一个孩子', grade: 2 }).expect(201));
      await db.wrongWord.create({ data: { childId: sibling.id, wordId: early.id, wrongCount: 1 } });
      const today = () => get('/study/today').set('X-Learning-Child', child.id).expect(200);
      const practice = (id: string, focus?: 'today') => post('/study/practice').set('X-Learning-Child', id)
        .send({ mode: 'review', ...(focus ? { focus } : {}) }).expect(201);
      const store = app.get(DataStore);
      const countToday = store.countToday.bind(store);
      const crossMidnightDuringCount = () => jest.spyOn(store, 'countToday').mockImplementationOnce(async (...args) => {
        const result = await countToday(...args);
        jest.setSystemTime(midnight);
        return result;
      });

      const todaySpy = crossMidnightDuringCount();
      const straddledToday = reply.today(await today());
      todaySpy.mockRestore();
      expect(straddledToday).toMatchObject({ day: '2023-12-31', reviewDue: 1, studiedToday: 1, recallReady: 0, recall30Ready: 0,
        nextReview: { day: '2024-01-01', count: 2 } });

      jest.setSystemTime(before);
      const startSpy = crossMidnightDuringCount();
      const straddledStart = reply.packet(await practice(child.id));
      startSpy.mockRestore();
      expect(straddledStart.words.map(word => word.id)).toEqual([old.id]);
      expect(reply.today(await today())).toMatchObject({ day: '2024-01-01', reviewDue: 2, studiedToday: 0, recallReady: 1, recall30Ready: 1,
        nextReview: { day: '2024-01-02', count: 1 } });

      jest.setSystemTime(before);
      expect(reply.packet(await practice(child.id, 'today'))).toMatchObject({ title: '先复习 1 个词', words: [{ id: old.id }] });
      expect(reply.packet(await practice(sibling.id, 'today'))).toMatchObject({ sessionId: '', words: [] });
      expect(reply.packet(await practice(sibling.id)).words.map(word => word.id)).toEqual([early.id]);

      jest.setSystemTime(midnight);
      await db.child.update({ where: { id: child.id }, data: { reviewLimitPerDay: 10 } });
      await db.reviewState.update({ where: { childId_wordId: { childId: child.id, wordId: further.id } }, data: { nextReviewAt: midnight } });
      expect(reply.today(await today()).reviewDue).toBe(4);
      const capped = reply.packet(await practice(child.id, 'today'));
      expect(capped.title).toBe('先复习 3 个词');
      expect(capped.words).toHaveLength(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('reports only the last seven Shanghai dates while retaining older practice words', async () => {
    jest.useFakeTimers({
      doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    try {
      jest.setSystemTime(new Date('2023-12-31T15:59:59.999Z'));
      const { get, child, db } = await lessonFamily();
      const [old, recent] = await db.word.findMany({ where: { unitId: garden, retired: false }, orderBy: { id: 'asc' }, take: 2 });
      const attempt = (wordId: string, createdAt: Date, correct: boolean, diagnosticOnly = false) => ({
        id: randomUUID(), childId: child.id, wordId, day: shanghaiDate(createdAt), createdAt, correct, diagnosticOnly,
        errorKind: correct ? null : 'meaning',
      });
      const oldError = new Date('2023-12-25T15:59:59.999Z');
      await db.studyAttempt.createMany({ data: [attempt(old.id, oldError, false), attempt(recent.id, new Date(), true)] });
      await db.wrongWord.create({ data: { childId: child.id, wordId: old.id, wrongCount: 1, updatedAt: oldError } });

      const endOfYear = reply.report(await get('/reports/weekly').expect(200));
      expect(endOfYear).toMatchObject({ period: { start: '2023-12-25', end: '2023-12-31' }, accuracy: 50 });
      expect(endOfYear.wrongTop).toEqual([{ id:old.id, audioUrl:toPublicWord(old).audioUrl, legacyMeaning:true, spelling: old.spelling, meaning: old.meaning, wrongCount: 1 }]);

      jest.setSystemTime(new Date('2023-12-31T16:00:00.000Z'));
      await db.studyAttempt.createMany({ data: [attempt(recent.id, new Date(), true), attempt(old.id, new Date(), false, true)] });
      const newYear = reply.report(await get('/reports/weekly').expect(200));
      expect(newYear).toMatchObject({ period: { start: '2023-12-26', end: '2024-01-01' }, accuracy: 100, studiedCount: 2, wrongTop: [] });
      expect(newYear.practiceSuggestion).not.toContain(old.spelling);

      await db.studyAttempt.createMany({ data: [
        attempt(recent.id, new Date('2023-12-27T09:00:00.000Z'), false),
        attempt(recent.id, new Date('2023-12-29T09:00:00.000Z'), false),
      ] });
      const repeated = reply.report(await get('/reports/weekly').expect(200));
      expect(repeated.wrongTop).toEqual([{ id:recent.id, audioUrl:toPublicWord(recent).audioUrl, legacyMeaning:true,spelling: recent.spelling, meaning: recent.meaning, wrongCount: 2 }]);
      expect(repeated.practiceSuggestion).toContain(recent.spelling);
      const notebook = reply.wrongWords(await get('/wrong-words').expect(200)).items;
      expect(notebook).toContainEqual(expect.objectContaining({ id: old.id, wrongCount: 1 }));
    } finally {
      jest.useRealTimers();
    }
  });

  it('settles an offline lesson after another device fills the daily quota without issuing more rewards', async () => {
    const { post, get, child, start, db } = await lessonFamily(2);
    const offline = await start();
    await db.practiceSession.update({ where: { id: offline.sessionId }, data: { createdAt: new Date(Date.now() - 86_400_000) } });
    const different = await db.unit.findFirstOrThrow({
      where: { id: { not: garden }, free: true, textbook: { grade: 2 }, words: { some: {} } },
    });
    const online = await start({ unitId: different.id });
    expect(online.words.map(word => word.id).some(id => offline.words.some(word => word.id === id))).toBe(false);
    const live = reply.score(await post('/study/sessions').send({ sessionId: online.sessionId, answers: online.words.map(grade) }).expect(201));
    expect(live).toMatchObject({ earnedPoints: 20, uncreditedAnswers: 0 });
    const submitted = { sessionId: offline.sessionId, answers: offline.words.map(grade) };
    const saved = reply.score(await post('/study/sessions').send(submitted).expect(201));
    expect(saved).toMatchObject({ correct: 2, total: 2, earnedPoints: 0, uncreditedAnswers: 2, studiedToday: 2 });
    await post('/study/sessions').send(submitted).expect(201).expect(saved);
    expect(await db.studyAttempt.count({ where: { childId: child.id, diagnosticOnly: true } })).toBe(2);
    expect(await db.reviewState.count({ where: { childId: child.id } })).toBe(2);
    expect(await db.walletLedger.count({ where: { childId: child.id } })).toBe(1);
    const dashboard = reply.today(await get('/study/today').expect(200));
    expect(dashboard).toMatchObject({ newRemaining: 0, studiedToday: 2 });
  });

  it('saves a partial overlap without letting an older incorrect answer overwrite newer mastery', async () => {
    const { post, child, start, db } = await lessonFamily(3);
    const offline = await start();
    await db.practiceSession.update({ where: { id: offline.sessionId }, data: { createdAt: new Date(Date.now() - 60_000) } });
    const online = await start();
    const [overlap] = online.words;
    await db.practiceSession.update({
      where: { id: online.sessionId }, data: { questions: JSON.stringify([overlap]) },
    });
    await post('/study/sessions').send({ sessionId: online.sessionId, answers: [grade(overlap)] }).expect(201);
    const stateBefore = await db.reviewState.findUniqueOrThrow({ where: { childId_wordId: { childId: child.id, wordId: overlap.id } } });
    const answers = offline.words.map(question => question.id === overlap.id ? { wordId: question.id, answer: '—' } : grade(question));
    const saved = reply.score(await post('/study/sessions').send({ sessionId: offline.sessionId, answers }).expect(201));
    expect(saved).toMatchObject({ uncreditedAnswers: 1, correct: 2, total: 3, earnedPoints: 20, studiedToday: 3 });
    expect(await db.reviewState.findUniqueOrThrow({ where: { childId_wordId: { childId: child.id, wordId: overlap.id } } })).toEqual(stateBefore);
    expect(await db.studyAttempt.findFirst({ where: { childId: child.id, diagnosticOnly: true } }))
      .toMatchObject({ wordId: overlap.id, correct: false, errorKind: 'skipped' });
  });

  it('keeps an issued answer gradeable after retirement and stops offering the retired word from wrong lists', async () => {
    const { post, get, child, start, db } = await lessonFamily(1);
    const first = await start();
    const [word] = first.words;
    await post('/study/sessions').send({ sessionId: first.sessionId, answers: [{ wordId: word.id, answer: '—' }] }).expect(201);
    const cached = await start({ mode: 'review', wordIds: [word.id] });
    expect(cached.words.map(question => question.id)).toEqual([word.id]);
    await db.word.update({ where: { id: word.id }, data: { retired: true } });
    try {
      const wrongs = reply.wrongWords(await get('/wrong-words').expect(200)).items;
      expect(wrongs).not.toContainEqual(expect.objectContaining({ id: word.id }));
      expect((await start({ mode: 'review', wordIds: [word.id] })).words).toEqual([]);
      const saved = reply.score(await post('/study/sessions').send({ sessionId: cached.sessionId, answers: cached.words.map(grade) }).expect(201));
      expect(saved).toMatchObject({ total: 1, correct: 1, earnedPoints: 0, uncreditedAnswers: 1 });
      expect(await db.studyAttempt.count({ where: { childId: child.id, wordId: word.id } })).toBe(2);
    } finally {
      await db.word.update({ where: { id: word.id }, data: { retired: false } });
    }
  });

  it('returns the previous printable score even after an unlearned unit is physically removed', async () => {
    const { post, child, start, db } = await lessonFamily(1);
    const unitId = 'temporary-' + randomUUID();
    await db.unit.create({
      data: {
        id: unitId, textbookId: 'original-g2-home-v1', title: '短暂的单元', order: 99, free: true,
        words: { create: { id: unitId + '-word', spelling: 'bud', meaning: '花蕾', phonetic: '/bʌd/', example: 'The bud is small.' } },
      },
    });
    const packed = await start({ unitId });
    await db.unit.delete({ where: { id: unitId } });
    const payload = { sessionId: packed.sessionId, answers: packed.words.map(grade) };
    const result = reply.score(await post('/study/sessions').send(payload).expect(201));
    expect(result).toMatchObject({ total: 1, correct: 1, earnedPoints: 0, uncreditedAnswers: 1 });
    await post('/study/sessions').send(payload).expect(201).expect(result);
    expect(await db.studyAttempt.count({ where: { childId: child.id } })).toBe(0);
  });

  it('saves a second device’s overlapping recall without counting it as another standardized result', async () => {
    const { post, get, child, start, db } = await lessonFamily(1);
    const first = await start();
    const [word] = first.words;
    await post('/study/sessions').send({ sessionId: first.sessionId, answers: first.words.map(grade) }).expect(201);
    await db.reviewState.update({
      where: { childId_wordId: { childId: child.id, wordId: word.id } },
      data: { createdAt: new Date(Date.now() - 8 * 86_400_000) },
    });
    const firstAssessment = await start({ focus: 'recall' });
    const duplicate = await start({ focus: 'recall' });
    await post('/study/sessions').send({ sessionId: firstAssessment.sessionId, answers: [{ wordId: word.id, answer: word.spelling }] }).expect(201);
    const saved = reply.score(await post('/study/sessions').send({ sessionId: duplicate.sessionId, answers: [{ wordId: word.id, answer: word.spelling }] }).expect(201));
    expect(duplicate.sessionId).toBe(firstAssessment.sessionId);
    expect(saved).toMatchObject({total:1,correct:1,uncreditedAnswers:0,earnedPoints:0,studiedToday:1});
    const stale = reply.score(await post('/study/sessions').send({ sessionId:duplicate.sessionId, answers:[{wordId:word.id,answer:'different'}]}).expect(201));
    expect(stale).toEqual({...saved,priorSubmission:true});
    expect(await db.studyAttempt.count({ where: { childId: child.id, assessmentDays: 7 } })).toBe(1);
    expect(reply.today(await get('/study/today').expect(200)).studiedToday).toBe(1);
  });

  it('records late answers while excluding them from both timely and legacy recall scores', async () => {
    const { post, get, child, start, db } = await lessonFamily(1);
    const first = await start();
    const [word] = first.words;
    await post('/study/sessions').send({ sessionId: first.sessionId, answers: first.words.map(grade) }).expect(201);
    const where = { childId_wordId: { childId: child.id, wordId: word.id } };
    await db.reviewState.update({ where, data: { createdAt: new Date(Date.now() - 8 * 86_400_000) } });
    const assessment = await start({ focus: 'recall' });
    await db.reviewState.update({ where, data: { createdAt: new Date(Date.now() - 10 * 86_400_000) } });
    const saved = reply.score(await post('/study/sessions').send({ sessionId: assessment.sessionId, answers: [{ wordId: word.id, answer: word.spelling }] }).expect(201));
    expect(saved).toMatchObject({ correct: 1, outsideWindow: 1, independentCorrect: 0, earnedPoints: 0 });
    const report = reply.report(await get('/reports/weekly').expect(200));
    expect(report.delayedRecall).toEqual({ total: 0, correct: 0, accuracy: null });
    expect(report.recallWindows[0]).toMatchObject({ days: 7, tested: 0, late: 1 });
  });

  it('rejects a room replay that moves a hint to a different step even when the total is unchanged', async () => {
    const { post, child } = await lessonFamily(1);
    const attempt = {
      childId: child.id, attemptId: randomUUID(), activity: 'garden-transfer', version: 1,
      startedAt: Date.now() - 1000, completedAt: Date.now(),
      steps: [
        { stepId: 'transfer-water', firstCorrect: true, assisted: true },
        { stepId: 'transfer-put', firstCorrect: true, assisted: false },
      ],
    };
    await post('/study/context-evidence').send(attempt).expect(201);
    await post('/study/context-evidence').send({
      ...attempt, steps: attempt.steps.map(step => ({ ...step, assisted: !step.assisted })),
    }).expect(409);
  });

  it('keeps one family’s devices on their selected child and prevents submissions from another family', async () => {
    const api = request(app.getHttpServer());
    const credentials = () => ({ username: 'lab-' + randomBytes(6).toString('hex'), password: randomBytes(12).toString('hex') });
    const family = credentials(), other = credentials();
    const first = reply.family(await api.post('/api/auth/family/register').send({...family,guardianConsent:'children-v1'}).expect(201)).token;
    const second = reply.family(await api.post('/api/auth/family/login').send(family).expect(201)).token;
    const outsider = reply.family(await api.post('/api/auth/family/register').send({...other,guardianConsent:'children-v1'}).expect(201)).token;
    const [childA, childB] = [
      reply.child(await api.post('/api/children').auth(first, { type: 'bearer' }).send({ nickname: '甲', grade: 2 }).expect(201)),
      reply.child(await api.post('/api/children').auth(second, { type: 'bearer' }).send({ nickname: '乙', grade: 7 }).expect(201)),
    ];
    const group = reply.packet(await api.post('/api/study/practice').auth(first, { type: 'bearer' }).set('X-Learning-Child', childA.id).send({}).expect(201));
    expect(group.childId).toBe(childA.id);
    const answers = group.words.map((word: { id: string; exercise: string; spelling: string; meaning: string }) => ({
      wordId: word.id, answer: ['spell', 'write'].includes(word.exercise) ? word.spelling : word.meaning,
    }));
    await api.get('/api/children').auth(outsider, { type: 'bearer' }).set('X-Learning-Child', childA.id).expect(404);
    await api.post('/api/study/sessions').auth(outsider, { type: 'bearer' }).send({ sessionId: group.sessionId, answers }).expect(404);
    const approved = reply.grant(await api.post('/api/auth/guardian/unlock').auth(second, { type: 'bearer' }).send(family).expect(201));
    await api.post('/api/children/' + childB.id + '/current').auth(second, { type: 'bearer' }).set('X-Guardian-Grant',approved.grant).expect(201);
    await api.post('/api/study/sessions').auth(first, { type: 'bearer' }).send({ sessionId: group.sessionId, answers }).expect(201);
    const db = app.get(PrismaService);
    expect(await db.studyAttempt.count({ where: { childId: childA.id } })).toBe(answers.length);
    expect(await db.studyAttempt.count({ where: { childId: childB.id } })).toBe(0);
  });

  it('consumes a recovery code once and revokes the previous learning sessions', async () => {
    const api = request(app.getHttpServer());
    const family = { username: 'recovery-' + randomBytes(5).toString('hex'), password: randomBytes(16).toString('hex') };
    const login = reply.family(await api.post('/api/auth/family/register').send({...family,guardianConsent:'children-v1'}).expect(201));
    const recovery = reply.recovery(await api.post('/api/auth/family/recovery-code').auth(login.token, { type: 'bearer' }).send(family).expect(201));
    const reset = { username: family.username, password: randomBytes(16).toString('hex'), recoveryCode: recovery.recoveryCode };
    const restored = reply.family(await api.post('/api/auth/family/reset').send(reset).expect(201));
    await api.get('/api/children').auth(login.token, { type: 'bearer' }).expect(401);
    await api.get('/api/children').auth(restored.token, { type: 'bearer' }).expect(200);
    await api.post('/api/auth/family/reset').send(reset).expect(401);
  });

  it('redeems a preset once, propagates later changes even without new rewards and isolates siblings', async () => {
    const api = request(app.getHttpServer());
    const login = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const post = (path: string) => api.post('/api/economy/' + path).auth(login.token, { type: 'bearer' }).send({});
    const get = (path: string) => api.get('/api/economy/' + path).auth(login.token, { type: 'bearer' });
    const child = reply.child(await api.post('/api/children').auth(login.token, { type: 'bearer' }).send({ nickname:'衣橱甲', grade:2 }).expect(201));
    const db = app.get(PrismaService);
    await app.get(WalletService).credit({ childId:child.id, eventId:'study:' + child.id + ':first', amount:500, reason:'fixture' });
    const first = reply.credits(await get('wallet?rewardCursor=0').expect(200));
    const latest = async () => reply.credits(await get('wallet?rewardCursor=' + first.nextCursor).expect(200));
    await post('inventory/table-center/equip').expect(400);
    await post('shop/table-center/buy').send({expectedPrice:60}).expect(409);
    await post('shop/table-center/buy').send({expectedPrice:-1}).expect(400);
    expect(reply.wallet(await get('wallet').expect(200)).balance).toBe(500);
    expect(await db.inventoryItem.count({where:{childId:child.id}})).toBe(0);
    const attempts = await Promise.all([post('shop/table-center/buy').send({expectedPrice:80}).expect(201),post('shop/table-center/buy').expect(201)]);
    expect(attempts.map(res => reply.purchase(res).alreadyOwned).sort()).toEqual([false,true]);
    expect(await db.walletLedger.count({where:{childId:child.id,delta:-80}})).toBe(1);
    expect(reply.wallet(await get('wallet').expect(200)).balance).toBe(420);
    expect((await latest()).roomStyle).toBeUndefined();
    await post('inventory/table-center/equip').expect(201);
    const initial = await latest();
    expect(initial.ledger).toEqual([]);
    expect(initial.roomStyle).toEqual({revision:1,night:false,outfit:'default',table:1,sofa:0});
    await post('shop/lamp-night/buy').expect(201);
    await post('inventory/lamp-night/equip').expect(201);
    await post('shop/outfit-mint/buy').expect(201);
    await post('shop/outfit-pink/buy').expect(201);
    await post('shop/outfit-mint/buy').expect(201); // A repeated purchase must not change the active coat.
    const after = await latest();
    expect(after.roomStyle).toEqual({revision:4,night:true,outfit:'pink',table:1,sofa:0});
    const catalog = reply.shop(await get('shop').expect(200));
    expect(catalog.items.filter((row:{equipped:boolean;category:string})=>row.equipped && row.category==='outfit'))
      .toMatchObject([{id:'outfit-pink'}]);
    await post('inventory/lamp-night/disable').expect(201);
    await post('inventory/table-center/equip').expect(201);
    const changed = reply.wallet(await get('wallet').expect(200));
    expect(changed.roomStyle).toEqual({revision:6,night:false,outfit:'pink',table:6,sofa:0});
    expect(changed.balance).toBe(60);
    const sibling = reply.child(await api.post('/api/children').auth(login.token, { type: 'bearer' }).send({ nickname:'衣橱乙', grade:2 }).expect(201));
    const other = await latest();
    expect(other.childId).toBe(sibling.id);
    expect(other.roomStyle).toBeUndefined();
    await post('inventory/lamp-night/disable').expect(400);
    await post('shop/table-center/buy').expect(400);
  });

  it('rolls back the debit and receipt when redemption cannot finish', async () => {
    const api = request(app.getHttpServer());
    const login = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const child = reply.child(await api.post('/api/children').auth(login.token, { type: 'bearer' }).send({nickname:'兑换保护',grade:2}).expect(201));
    const wallet = app.get(WalletService);
    const shop = app.get(ShopService);
    const db = app.get(PrismaService);
    await wallet.credit({childId:child.id,eventId:randomUUID(),amount:80,reason:'fixture'});
    const debit = wallet.debit.bind(wallet);
    const failure = jest.spyOn(wallet, 'debit').mockImplementationOnce(async (params, tx) => {
      await debit(params, tx);
      throw new Error('interrupted redemption');
    });
    try {
      await expect(shop.buy(child.id, 'table-center')).rejects.toThrow('interrupted redemption');
    } finally { failure.mockRestore(); }
    expect(await wallet.getBalance(child.id)).toBe(80);
    expect(await db.walletLedger.count({where:{childId:child.id}})).toBe(1);
    expect(await db.inventoryItem.count({where:{childId:child.id}})).toBe(0);
    expect(await shop.buy(child.id, 'table-center')).toMatchObject({balance:0,alreadyOwned:false});
  });

  it('pages old unclaimed study rewards once, including rewards after the first page', async () => {
    const api = request(app.getHttpServer());
    const login = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const child = reply.child(await api.post('/api/children').auth(login.token, { type: 'bearer' }).send({ nickname: '奖励补账', grade: 2 }).expect(201));
    const db = app.get(PrismaService);
    const original = Array.from({ length: 140 }, (_, index) => ({ id: randomUUID(), childId: child.id, eventId: 'study:' + child.id + ':legacy-' + index, delta: 1, balanceAfter: index + 1, reason: 'fixture' }));
    await db.walletLedger.createMany({ data: original });
    const list = (cursor: number) => api.get('/api/economy/wallet?rewardCursor=' + cursor).auth(login.token, { type: 'bearer' });
    const first = reply.credits(await list(0).expect(200));
    const second = reply.credits(await list(first.nextCursor).expect(200));
    expect(first.ledger).toHaveLength(128);
    expect(first.hasMore).toBe(true);
    expect(second.ledger).toHaveLength(12);
    expect(second.hasMore).toBe(false);
    expect(new Set([...first.ledger, ...second.ledger].map(row => row.eventId))).toEqual(new Set(original.map(row => row.eventId)));
    expect(reply.credits(await list(0).expect(200)).nextCursor).toBe(first.nextCursor);
  });

  it('preserves operator changes to missions and shop items on startup', async () => {
    const db = app.get(PrismaService);
    const task = await db.dailyTaskDef.findFirstOrThrow();
    const item = await db.shopItem.findFirstOrThrow();
    try {
      await db.dailyTaskDef.update({where:{id:task.id},data:{active:false,title:'我的练习任务',target:12}});
      await db.shopItem.update({where:{id:item.id},data:{active:false,name:'特制小桌',price:71}});
      await app.get(DataStore).onModuleInit();
      expect(await db.dailyTaskDef.findUnique({where:{id:task.id}})).toMatchObject({active:false,title:'我的练习任务',target:12});
      expect(await db.shopItem.findUnique({where:{id:item.id}})).toMatchObject({active:false,name:'特制小桌',price:71});
    } finally {
      await db.dailyTaskDef.update({where:{id:task.id},data:task});
      await db.shopItem.update({where:{id:item.id},data:item});
    }
  });

  it('keeps check-in and task receipts atomic under failed credits and double taps', async () => {
    const api = request(app.getHttpServer());
    const auth = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const child = reply.child(await api.post('/api/children').auth(auth.token,{type:'bearer'})
      .send({nickname:'小雨',grade:3,newWordsPerDay:10}).expect(201));
    const db = app.get(PrismaService);
    const missions = app.get(MissionService);
    const wallet = app.get(WalletService);
    const day = shanghaiDate();
    const childId = child.id;
    const word = await db.word.findFirstOrThrow();
    const taskId = 'task-study-3';
    for (const [action,payment] of [
      [()=>missions.checkIn(childId),10],
      [()=>missions.claimTask(childId,taskId),15],
    ] as const) {
      if (payment === 15) {
        for (let i=0;i<5;i++) {
          await db.studyAttempt.create({data:{id:randomUUID(),childId,wordId:word.id,day,review:i>0,
            diagnosticOnly:i===3,recallAssessment:i===4,rating:3,correct:true}});
        }
        const status=await missions.status(childId);
        expect(status.childId).toBe(childId);
        expect(status.tasks.find(task=>task.id==='task-review-3')).toMatchObject({metric:'review_correct',progress:2});
        expect(status.tasks.find(task=>task.id==='task-correct-5')?.progress).toBe(3);
      }
      const start = await wallet.getBalance(childId);
      const fail = jest.spyOn(wallet,'credit').mockRejectedValueOnce(new Error('credit unavailable'));
      try { await expect(action()).rejects.toThrow('credit unavailable'); }
      finally { fail.mockRestore(); }
      const view=await missions.status(childId);
      expect(view.balance).toBe(start);
      if (payment === 10) expect(view.checkIn.done).toBe(false);
      else expect(view.tasks.find(task=>task.id===taskId)?.claimed).toBe(false);
      const replies = await Promise.all([action(),action()]);
      expect(replies.filter(result=>!result.already)).toHaveLength(1);
      expect(replies.map(result=>result.balance)).toEqual([start+payment,start+payment]);
      expect(await wallet.getBalance(childId)).toBe(start+payment);
    }
    expect(await db.walletLedger.count({where:{childId}})).toBe(2);
  });

  it('retires purchase creation and mock payments without changing historical orders', async () => {
    const api = request(app.getHttpServer());
    const auth = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const db = app.get(PrismaService);
    const get = (path: string) => api.get('/api/membership/' + path).auth(auth.token, { type: 'bearer' });
    const post = (path: string) => api.post('/api/membership/' + path).auth(auth.token, { type: 'bearer' });
    const row = await db.order.create({ data: { id: randomUUID(), parentId: auth.user.id, planId: 'month',
      amount: 1580, status: 'paid', channel: 'mock', paidAt: new Date() } });
    await get('plans').expect(200, { items: [] });
    await post('orders').send({ planId: 'month' }).expect(410);
    await post('orders/' + row.id + '/mock-pay').expect(410);
    expect(reply.orders(await get('orders').expect(200)).items).toMatchObject([{ amount: 1580, status: 'paid' }]);
    expect(await db.order.findMany({ where: { parentId: auth.user.id } })).toEqual([row]);
    expect(await db.membership.findUnique({ where: { parentId: auth.user.id } })).toBeNull();
  });

  it('checks a signed payment once, rejects amount mismatches, and keeps query timeouts pending', async () => {
    const api = request(app.getHttpServer());
    const auth = reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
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
    process.env.WECHAT_PLATFORM_KEY_ID = 'PUB_KEY_ID_merchant-lab';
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
        .set('Wechatpay-Serial', 'PUB_KEY_ID_merchant-lab')
        .set('Wechatpay-Timestamp', timestamp).set('Wechatpay-Nonce', nonce).set('Wechatpay-Signature', signature).send(body);
    }
    const sync = (id: string) => api.post('/api/membership/orders/' + id + '/sync').auth(auth.token,{type:'bearer'});
    function providerResponse(
      body: Record<string, unknown>,
      changes: { signed?: boolean; serial?: string; seconds?: string } = {},
    ) {
      const text = JSON.stringify(body);
      const seconds = changes.seconds ?? timestamp;
      const headers = new Headers({ 'Content-Type':'application/json' });
      if (changes.signed !== false) {
        headers.set('Wechatpay-Serial', changes.serial ?? 'PUB_KEY_ID_merchant-lab');
        headers.set('Wechatpay-Timestamp', seconds);
        headers.set('Wechatpay-Nonce', nonce);
        const signature = sign('RSA-SHA256', Buffer.from([seconds, nonce, text, ''].join('\n')), privateKey);
        headers.set('Wechatpay-Signature', signature.toString('base64'));
      }
      return new Response(text, { headers });
    }
    try {
      await notification(901).expect(400);
      await notification(900).set('Wechatpay-Signature', 'invalid-signature').expect(400);
      const query = jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new DOMException('query timeout', 'TimeoutError'));
      await sync(checkout.id).expect(503);
      const approved = {
        appid:'payment-lab', mchid:'merchant-lab', out_trade_no:outTradeNo,
        trade_state:'SUCCESS', transaction_id:'transaction-lab', amount:{total:900},
      };
      query.mockResolvedValueOnce(providerResponse(approved, { signed:false }));
      await sync(checkout.id).expect(503);
      query.mockResolvedValueOnce(providerResponse(approved, { serial:'other-key' }));
      await sync(checkout.id).expect(503);
      query.mockResolvedValueOnce(providerResponse(approved, { seconds:String(Number(timestamp) - 301) }));
      await sync(checkout.id).expect(503);
      for (const changed of [{appid:'other-app'}, {mchid:'other-merchant'}, {out_trade_no:'other-order'}]) {
        query.mockResolvedValueOnce(providerResponse({ ...approved, ...changed }));
        await sync(checkout.id).expect(503);
      }
      query.mockResolvedValueOnce(providerResponse({ ...approved, trade_state:'NOTPAY', transaction_id:undefined }));
      expect(reply.order(await sync(checkout.id).expect(201)).order.status).toBe('pending');
      expect((await db.order.findUniqueOrThrow({where:{id:checkout.id}})).status).toBe('pending');
      expect(await db.membership.findUnique({where:{parentId:auth.user.id}})).toBeNull();
      query.mockResolvedValueOnce(providerResponse(approved));
      expect(reply.order(await sync(checkout.id).expect(201)).order.status).toBe('paid');
      expect(new Headers(query.mock.calls.at(-1)?.[1]?.headers).get('Wechatpay-Serial')).toBe('PUB_KEY_ID_merchant-lab');
      query.mockRestore();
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
      jest.restoreAllMocks();
      for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
      Object.assign(process.env, saved);
    }
  });


  it('previews a bulk vocabulary correction before publishing it atomically', async () => {
    const api = request(app.getHttpServer()), db = app.get(PrismaService);
    const admin = reply.admin(await api.post('/api/admin/auth/login').send({ username: 'admin', password: 'Admin123!' }).expect(201));
    const word = await db.word.findFirstOrThrow({ where: { spelling: 'hello' } });
    const publish = (path: string) => api.post('/api/admin/words/import/' + path).auth(admin.token, { type: 'bearer' });
    const data = { unitId: word.unitId, rows: 'hello\t你好，见面打招呼\nlantern\t灯笼' };
    const view = reply.words(await publish('preview').send(data).expect(201));
    expect(view.rows.map((row: {before: unknown}) => Boolean(row.before))).toEqual([true, false]);
    expect((await db.word.findUniqueOrThrow({ where: { id: word.id } })).meaning).toBe(word.meaning);
    await publish('publish').send({ ...data, previewId: view.previewId }).expect(201);
    expect((await db.word.findUniqueOrThrow({ where: { id: word.id } })).meaning).toBe('你好，见面打招呼');
    expect(await db.word.count({ where: { spelling: 'lantern', unitId: word.unitId } })).toBe(1);
    await publish('publish').send({ ...data, previewId: view.previewId }).expect(400);
    const revision=(await app.get(AdminService).latestImport(word.unitId)).revision;
    await publish('rollback/' + word.unitId).expect(400);
    await publish('rollback/' + word.unitId).send({revision}).expect(201);
    expect((await db.word.findUniqueOrThrow({ where: { id: word.id } })).meaning).toBe(word.meaning);
    expect(await db.word.count({ where: { spelling: 'lantern', unitId: word.unitId, retired: true } })).toBe(1);
    expect(await db.wordImportRevision.count({ where: { unitId: word.unitId, revertedAt: { not: null } } })).toBe(1);
    await publish('rollback/' + word.unitId).send({revision}).expect(201).expect(res=>{expect(res.body).toMatchObject({alreadyReverted:true,revision})});
  });

  it('does not remove owned items or erase previously granted task rewards from the admin view',async()=>{
    const db=app.get(PrismaService),admin=app.get(AdminService);
    const parentId=randomUUID(),childId=randomUUID(),itemId=randomUUID(),taskId=randomUUID();
    await db.parent.create({data:{id:parentId,openid:parentId,nickname:'测试',children:{create:{id:childId,grade:1,nickname:'测试'}}}});
    await db.shopItem.create({data:{id:itemId,name:'测试',category:'outfit',price:8,desc:'测试',roomAction:'{}'}});
    await db.dailyTaskDef.create({data:{id:taskId,key:taskId,title:'测试',desc:'测试',metric:'correct',target:1,reward:6}});
    try{
      await db.inventoryItem.create({data:{childId,itemId,equipped:true}});
      await db.dailyTaskClaim.create({data:{childId,taskId,day:'2026-12-16',reward:6}});
      const itemVersion=(await admin.listShop()).find(row=>row.id===itemId)!.expectedVersion;
      const taskVersion=(await admin.listTasks()).find(row=>row.id===taskId)!.expectedVersion;
      const results=await Promise.allSettled([admin.deleteShop(itemId,itemVersion),admin.deleteTask(taskId,taskVersion)]);
      expect(await db.inventoryItem.count({where:{childId,itemId,equipped:true}})).toBe(1);
      expect(await db.dailyTaskClaim.count({where:{childId,taskId}})).toBe(1);
      expect(results.every(r=>r.status==='rejected')).toBe(true);
      const row={id:randomUUID(),name:'草稿',category:'decor',price:10,desc:'测试',roomAction:'{}',active:false};
      await admin.upsertShop({...row,mode:'create'});
      await admin.deleteShop(row.id,(await admin.listShop()).find(i=>i.id===row.id)!.expectedVersion);
      await expect(admin.upsertShop({...row,mode:'edit'})).rejects.toHaveProperty('status',400);
      expect(await db.shopItem.count({where:{id:row.id}})).toBe(0);
    }finally{
      await db.parent.delete({where:{id:parentId}});
      await db.shopItem.deleteMany({where:{id:itemId}});
      await db.dailyTaskDef.deleteMany({where:{id:taskId}});
    }
  });

  it('removes empty catalog units after retiring their unused words while protecting linked reviews',async()=>{
    const db=app.get(PrismaService),admin=app.get(AdminService);
    const id=randomUUID(),unitId=randomUUID(),word=randomUUID(),parentId=randomUUID(),childId=randomUUID();
    await db.textbook.create({data:{id,name:'测试',publisher:'测试',grade:1,volume:'上'}});
    await db.unit.create({data:{id:unitId,textbookId:id,title:'测试',order:1,free:true}});
    await db.parent.create({data:{id:parentId,openid:parentId,nickname:'测试',children:{create:{id:childId,grade:1,textbookId:id,nickname:'测试'}}}});
    try{
      const unused=await admin.upsertWord({id:word,unitId,spelling:'paper',meaning:'纸',phonetic:'',example:'Here is some paper.'});
      await admin.deleteWord(word,unused.expectedVersion);
      const version=(await admin.listUnits(id))[0].expectedVersion;
      expect((await admin.listUnits(id))[0]._count.words).toBe(0);
      await db.reviewState.create({data:{wordId:word,childId,nextReviewAt:new Date(),box:1,intervalDays:1}});
      await expect(admin.deleteUnit(unitId,version)).rejects.toHaveProperty('status',400);
      expect(await db.reviewState.count({where:{wordId:word,childId}})).toBe(1);
      await db.reviewState.deleteMany({where:{wordId:word,childId}});
      await admin.deleteUnit(unitId,version);
      await expect(admin.deleteTextbook(id,(await admin.listTextbooks()).find(t=>t.id===id)!.expectedVersion)).rejects.toHaveProperty('status',400);
    }finally{
      await db.parent.delete({where:{id:parentId}});
      await db.textbook.deleteMany({where:{id}});
    }
  });

  it('keeps manual credit receipts scoped, rejects conflicting retries and never grants a study credit', async () => {
    const db = app.get(PrismaService), admin = app.get(AdminService);
    const [one,two] = [randomUUID(),randomUUID()];
    const owner = await db.parent.create({ data: {
      id:randomUUID(),openid:randomUUID(),nickname:'管理测试',
      children:{create:[one,two].map(id=>({id,nickname:'测试',grade:3}))},
    } });
    const data = {eventId:randomUUID(),amount:17,reason:'阅读练习'};
    try {
      expect(await admin.creditWallet(one,data)).toMatchObject({balance:17,applied:true});
      await admin.creditWallet(one,{...data,eventId:randomUUID(),amount:3});
      expect(await admin.creditWallet(one,data)).toMatchObject({balance:20,applied:false});
      await expect(admin.creditWallet(two,data)).rejects.toHaveProperty('status',409);
      await expect(admin.creditWallet(one,{...data,amount:20})).rejects.toHaveProperty('status',409);
      await expect(admin.creditWallet(one,{...data,reason:'不同原因'})).rejects.toHaveProperty('status',409);
      await expect(admin.creditWallet(one,{...data,eventId:'study:'+one+':'+randomUUID()})).rejects.toHaveProperty('status',400);
      await expect(admin.creditWallet(one,{...data,eventId:randomUUID(),amount:2147483640})).rejects.toHaveProperty('status',400);
      expect(await db.walletLedger.count({where:{childId:one}})).toBe(2);
      const manual=await admin.manualCredits(one,data.eventId);
      expect(manual.items).toHaveLength(1);
      expect(manual.items[0].delta).toBe(17);
      expect((await admin.manualCredits(two,data.eventId)).items).toEqual([]);
      expect(await db.roomLearningCredit.count({where:{childId:one}})).toBe(0);
      expect(await db.wallet.findUnique({where:{childId:two}})).toBeNull();
    } finally { await db.parent.delete({where:{id:owner.id}}); }
  });

  it('groups dashboard dates by Shanghai midnight and limits operation summaries to their audience', async () => {
    const db = app.get(PrismaService), admin = app.get(AdminService);
    const id=randomUUID(), other=randomUUID(), now=new Date('2034-01-01T00:04:00+08:00');
    await db.parent.create({data:{id,openid:id,nickname:'报表测试'}});
    try {
      for (const offset of [0,1]) {
        await db.order.create({data:{id:randomUUID(),parentId:id,planId:'qa',amount:1,status:'paid',
          createdAt:new Date(Date.parse('2033-12-31T16:00:00Z')-offset)}});
      }
      for (const adminId of [id,other]) {
        await db.adminAuditLog.create({data:{
          id:randomUUID(),adminId,username:adminId,role:'ADMIN',action:'预览',method:'POST',path:'/admin',createdAt:now,
        }});
      }
      const view=await admin.dashboard({id,role:'ADMIN'},now);
      const family=(await admin.listParents({q:id})).items.find(row=>row.id===id);
      expect(family?.openid).toBe('••••'+id.slice(-4));
      // This fixture lives in 2034. The first-page snapshot must use the same
      // simulated clock as the dashboard, not today's real date.
      const clock=jest.spyOn(Date,'now').mockReturnValue(+now);
      try {expect((await admin.listOrders({q:id})).total).toBe(2)}
      finally{clock.mockRestore()}
      expect(view.learning).toMatchObject({opened:0,finished:0,formal:0,diagnostic:0});
      expect(view.last7Days.slice(-2)).toEqual([
        {day:'2033-12-31',total:1,paid:1},{day:'2034-01-01',total:1,paid:1},
      ]);
      expect(view.recentAudits.map(row=>row.username)).toEqual([id]);
      expect((await admin.dashboard({id,role:'SUPER_ADMIN'},now)).recentAudits.map(r=>r.username)).toContain(other);
    } finally {
      await db.adminAuditLog.deleteMany({where:{adminId:{in:[id,other]}}});
      await db.order.deleteMany({where:{parentId:id}});
      await db.parent.delete({where:{id}});
    }
  });

  it('serializes two administrator changes and preserves at least one enabled superadmin', async () => {
    const db=app.get(PrismaService), admin=app.get(AdminService);
    const left=randomUUID(), right=randomUUID();
    const passwordHash=hashPassword(randomUUID());
    for (const id of [left,right]) {
      await db.adminUser.create({data:{id,username:'r-'+id,role:'SUPER_ADMIN',passwordHash}});
    }
    try {
      const listed=await admin.listAdmins();
      const update=(id:string,actor:string)=>admin.updateAdmin(id,{
        enabled:false,expectedVersion:listed.find(row=>row.id===id)!.expectedVersion,
      },{id:actor,role:'SUPER_ADMIN'});
      const results=await Promise.allSettled([update(left,right),update(right,left)]);
      expect(results.filter(row=>row.status==='fulfilled')).toHaveLength(1);
      expect(await db.adminUser.count({where:{id:{in:[left,right]},enabled:true}})).toBe(1);
    } finally { await db.adminUser.deleteMany({where:{id:{in:[left,right]}}}); }
  });

  describe('production admin safeguards', () => {
    const envKeys = ['NODE_ENV', 'BOOTSTRAP_ADMIN_USERNAME', 'BOOTSTRAP_ADMIN_PASSWORD'] as const;
    const [developmentRoot, developmentAdmin] = DEV_ADMIN_CREDENTIALS;
    let saved: Map<string, string | undefined>;

    beforeEach(() => {
      saved = new Map(envKeys.map(key => [key, process.env[key]]));
      delete process.env.BOOTSTRAP_ADMIN_USERNAME;
      delete process.env.BOOTSTRAP_ADMIN_PASSWORD;
    });

    afterEach(() => {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });

    it('blocks migrated development passwords and development tokens while a configured admin can sign in', async () => {
      const api = request(app.getHttpServer());
      const db = app.get(PrismaService);
      const login = (username: string, password: string) => api.post('/api/admin/auth/login').send({ username, password });
      const configured = { id: randomUUID(), username: 'configured-' + randomUUID(), password: randomBytes(20).toString('hex') };
      await db.adminUser.create({
        data: { id: configured.id, username: configured.username, passwordHash: hashPassword(configured.password), role: 'ADMIN', enabled: true },
      });
      const old = reply.admin(await login(developmentAdmin.username, developmentAdmin.password).expect(201));
      process.env.NODE_ENV = 'production';
      await login(developmentAdmin.username, developmentAdmin.password).expect(401);
      await login(developmentRoot.username, developmentRoot.password).expect(401);
      await api.get('/api/admin/me').auth(old.token, { type: 'bearer' }).expect(401);
      const signed = reply.admin(await login(configured.username, configured.password).expect(201));
      await api.get('/api/admin/me').auth(signed.token, { type: 'bearer' }).expect(200);
    });

    it('recovers only the enabled legacy superadmin by explicit bootstrap and preserves later credentials', async () => {
      const api = request(app.getHttpServer());
      const db = app.get(PrismaService);
      const store = app.get(DataStore);
      const username = developmentRoot.username;
      const before = await db.adminUser.findUniqueOrThrow({ where: { username } });
      const newPassword = randomBytes(20).toString('hex');
      process.env.NODE_ENV = 'production';
      process.env.BOOTSTRAP_ADMIN_USERNAME = 'unrelated-root';
      process.env.BOOTSTRAP_ADMIN_PASSWORD = newPassword;
      await store.onModuleInit();
      expect(await db.adminUser.findUnique({ where: { username: 'unrelated-root' } })).toBeNull();

      process.env.BOOTSTRAP_ADMIN_USERNAME = username;
      await db.adminUser.update({ where: { username }, data: { enabled: false } });
      await store.onModuleInit();
      expect((await db.adminUser.findUniqueOrThrow({ where: { username } })).passwordHash).toBe(before.passwordHash);
      await db.adminUser.update({ where: { username }, data: { enabled: true, role: 'ADMIN' } });
      await store.onModuleInit();
      expect((await db.adminUser.findUniqueOrThrow({ where: { username } })).passwordHash).toBe(before.passwordHash);
      await db.adminUser.update({ where: { username }, data: { role: developmentRoot.role } });

      process.env.BOOTSTRAP_ADMIN_PASSWORD = developmentRoot.password;
      await expect(store.onModuleInit()).rejects.toThrow(/独立密码/);
      process.env.BOOTSTRAP_ADMIN_PASSWORD = newPassword;
      await store.onModuleInit();
      const recovered = await db.adminUser.findUniqueOrThrow({ where: { username } });
      expect(recovered.id).toBe(before.id);
      expect(recovered.passwordHash).not.toBe(before.passwordHash);
      const auth = reply.admin(await api.post('/api/admin/auth/login').send({ username, password: newPassword }).expect(201));
      await api.get('/api/admin/admins').auth(auth.token, { type: 'bearer' }).expect(200);

      process.env.BOOTSTRAP_ADMIN_PASSWORD = randomBytes(20).toString('hex');
      await store.onModuleInit();
      expect((await db.adminUser.findUniqueOrThrow({ where: { username } })).passwordHash).toBe(recovered.passwordHash);
    });

    it('denies published passwords on mutations and retires legacy and previously issued tokens after rotation', async () => {
      const api = request(app.getHttpServer());
      const db = app.get(PrismaService);
      const configured = { id: randomUUID(), username: 'rotate-' + randomUUID(), password: randomBytes(20).toString('hex') };
      await db.adminUser.create({
        data: { id: configured.id, username: configured.username, passwordHash: hashPassword(configured.password), role: 'SUPER_ADMIN', enabled: true },
      });
      process.env.NODE_ENV = 'production';
      const login = (password: string) => api.post('/api/admin/auth/login').send({ username: configured.username, password });
      const me = (token: string) => api.get('/api/admin/me').auth(token, { type: 'bearer' });
      const before = reply.admin(await login(configured.password).expect(201));
      const oldPayload = Buffer.from(JSON.stringify({ sub: configured.id, typ: 'admin', role: 'SUPER_ADMIN', exp: Date.now() + 60_000 })).toString('base64url');
      const oldSignature = createHmac('sha256', adminAuthSecret()).update(oldPayload).digest('base64url');
      await me(oldPayload + '.' + oldSignature).expect(401);
      const version=(await app.get(AdminService).listAdmins()).find(row=>row.id===configured.id)!.expectedVersion;
      const rotate = (password: string) => api.patch('/api/admin/admins/' + configured.id)
        .auth(before.token, { type: 'bearer' }).send({ password, expectedVersion:version });

      for (const { password } of DEV_ADMIN_CREDENTIALS) {
        await api.post('/api/admin/admins').auth(before.token, { type: 'bearer' })
          .send({ username: 'blocked-' + randomUUID(), role: 'ADMIN', password }).expect(400);
        await rotate(password).expect(400);
      }
      await me(before.token).expect(200);
      const changed = randomBytes(20).toString('hex');
      await rotate(changed).expect(200);
      await me(before.token).expect(401);
      await login(configured.password).expect(401);
      const after = reply.admin(await login(changed).expect(201));
      await me(after.token).expect(200);
    });
  });

  describe('catalog integrity', () => {
    const bookId = 'qa-' + randomUUID();
    const altBook = 'qa-' + randomUUID();
    const unitId = 'u-' + randomUUID();
    const otherUnit = 'u-' + randomUUID();
    const parentName = 'qa-' + randomUUID().slice(0, 12);
    const book = { id: bookId, name: '独立测试教材', grade: 4, publisher: '测试', volume: '上册' };
    const unit = { id: unitId, title: '松鼠', textbookId: bookId, order: 1, free: true };
    const word = { id: 'w-' + randomUUID(), unitId, spelling: 'tree', phonetic: '', meaning: '树', example: '' };
    let key: string;
    let parent: string;
    let child: string;
    const admin = (path: string) => request(app.getHttpServer()).post('/api/admin/' + path).auth(key, { type: 'bearer' });
    const get = (path: string) => request(app.getHttpServer()).get('/api/' + path).auth(parent, { type: 'bearer' });
    beforeEach(async () => {
      const api = request(app.getHttpServer());
      // The rotation tests deliberately retire built-in accounts. Use a fresh
      // operator for each scenario, including when the whole suite runs together.
      const username = 'catalog-' + randomUUID();
      const password = randomUUID();
      await app.get(PrismaService).adminUser.create({
        data: { id: randomUUID(), username, passwordHash: hashPassword(password), role: 'ADMIN' },
      });
      key = reply.admin(await api.post('/api/admin/auth/login').send({ username, password }).expect(201)).token;
      parent = reply.family(await api.post('/api/auth/family/register')
        .send({guardianConsent:'children-v1', username: parentName + '-' + randomUUID().slice(0, 6), password: randomUUID() }).expect(201)).token;
      await admin('textbooks').send(book).expect(201);
      await admin('textbooks').send({ ...book, id: altBook }).expect(201);
      await admin('units').send(unit).expect(201);
      await admin('units').send({ ...unit, id: otherUnit, order: 2 }).expect(201);
      await admin('words').send(word).expect(201);
      child = reply.child(await api.post('/api/children').auth(parent, { type: 'bearer' })
        .send({ grade: book.grade, textbookId: book.id, nickname: '小树' }).expect(201)).id;
    });
    afterEach(async () => {
      const db = app.get(PrismaService);
      await db.textbook.deleteMany({ where: { id: { in: [bookId, altBook] } } });
    });
    it('does not change the grade of a book a child is studying', async () => {
      const version=(await app.get(AdminService).listTextbooks()).find(b=>b.id===book.id)!.expectedVersion;
      await admin('textbooks').send({ ...book, grade: 9,expectedVersion:version }).expect(400);
      await admin('textbooks').send({ ...book, name: '更新名称',expectedVersion:version }).expect(201);
      await admin('textbooks').send({ ...book,expectedVersion:version }).expect(400);
      const shelves = reply.textbooks(await get('textbooks').expect(200));
      expect(shelves.items.find(item => item.id === book.id)).toMatchObject({
        grade: book.grade, name: '更新名称', units: [{ id: unitId, wordCount: 1, learnedCount: 0 }, { id: otherUnit, wordCount: 0 }],
      });
      expect(reply.children(await get('children').expect(200)).currentChildId).toBe(child);
    });
    it('does not move a unit or a word through reuse of another catalogue id', async () => {
      await admin('units').send({ ...unit, textbookId: altBook }).expect(400);
      await admin('words').send({ ...word, unitId: otherUnit }).expect(400);
      const current=(await app.get(AdminService).listWords({unitId})).items[0];
      await admin('words').send({ ...word, meaning: '树木' }).expect(400);
      await admin('words').send({ ...current, meaning: '树木' }).expect(201);
      await admin('words').send({ ...current, example:'old' }).expect(400);
      const words = reply.unit(await get('units/' + unitId + '/words').expect(200));
      expect(words.unit).toMatchObject({ id: unitId, wordCount: 1 });
      expect(words.words).toMatchObject([{ id: word.id, meaning: '树木' }]);
      await get('units/no-unit-' + randomUUID() + '/words').expect(404);
    });
    it('keeps case-sensitive meanings and import order, scopes retries to a single batch',async()=>{
      const service = app.get(AdminService);
      async function publish(rows:string){
        const preview=await service.importPreview({unitId,rows});
        const result=await service.publishImport({unitId,rows,previewId:preview.previewId});
        if(!result.revision)throw Error('发布未生成批次');
        return {...result,revision:result.revision};
      }
      const original=(await service.listWords({unitId})).items[0];
      await expect(service.upsertWord({...original,spelling:'window'})).rejects.toMatchObject({status:400});
      const a=await publish('WHO\t世界卫生组织\nwho\t谁\napple\t苹果\npeach\t桃');
      const b=await publish('pear\t梨');
      const lesson=reply.unit(await get('units/'+unitId+'/words').expect(200));
      expect(lesson.words.map(w=>w.spelling)).toEqual([original.spelling,'WHO','who','apple','peach','pear']);
      await expect(service.rollbackImport(unitId,a.revision)).rejects.toMatchObject({status:400});
      await service.rollbackImport(unitId,b.revision);
      await expect(service.rollbackImport(unitId,b.revision)).resolves.toMatchObject({alreadyReverted:true});
      expect((await service.latestImport(unitId)).revision).toBe(a.revision);
      expect((await service.listWords({unitId})).total).toBe(5);
    });

    it('validates teaching content, retries safely, and does not overwrite a different sense',async()=>{
      const svc=app.get(AdminService);
      const base={unitId,requestId:randomUUID(),spelling:'bank',meaning:'银行',example:'The bank is open.',phonetic:''};
      const first=await svc.upsertWord(base);
      expect((await svc.upsertWord(base)).id).toBe(first.id);
      await expect(svc.upsertWord({...base,spelling:'汉字'})).rejects.toMatchObject({status:400});
      const draft=(rows:string)=>svc.importPreview({unitId,rows});
      const publish=async(rows:string)=>svc.publishImport({unitId,rows,previewId:(await draft(rows)).previewId});
      await expect(draft('ice cream\t冰激凌\nice  cream\t冷饮')).rejects.toMatchObject({status:400});
      expect((await draft('bank\t河岸')).rows[0].after.example).toBe('');
      expect((await draft('bank\t银行\t\t"bank\nopen"')).rows[0].after.example).toBe('bank\nopen');
      expect((await publish('bank\t银行')).count).toBe(0);
      const newSense=await publish('bank\t河岸\t\t\t新增');
      expect(newSense.count).toBe(1);
      expect((await draft('bank\t另一义项')).rows[0].needsChoice).toBe(true);
      expect((await draft('bank\t银行机构\t\t\t'+first.id)).rows[0].before?.id).toBe(first.id);
      const d=await draft('red\t红色\t\tThe grass is green.');
      expect(d.rows[0].media.checkSentence).toBe(true);
      const saved=(await svc.listUnits(bookId)).find(x=>x.id===unitId)!;
      await svc.upsertUnit({...unit,expectedVersion:saved.expectedVersion,title:'新版'});
      await expect(svc.publishImport({unitId,rows:'red\t红色\t\tThe grass is green.',previewId:d.previewId,checkedExamples:true})).rejects.toMatchObject({status:400});
      const updated=await svc.upsertWord({...first,meaning:'银行机构'});
      expect(updated.meaning).toBe('银行机构');
    });

    it('blocks invisible lesson content while preserving real IPA, apostrophes and quoted newlines',async()=>{
      for (const [spelling,meaning] of [['leaf','\u200b\u200d'],['s\u200beed','种子'],['seed','[清空]'],['room','\u3164']]){
        await admin('words/import/preview').send({unitId,rows:spelling+'\t'+meaning}).expect(400);
        await admin('words').send({...word,id:undefined,spelling,meaning}).expect(400);
      }
      const draft=await app.get(AdminService).importPreview({unitId,rows:"bird’s nest\t鸟巢\t/bɜːdz nest/\t\"A bird’s nest\nin the tree.\""});
      expect(draft.rows[0].after.example).toContain('\n');
      expect((await app.get(AdminService).listWords({unitId})).total).toBe(1);
    });
    it('stops the same sense from entering twice through different spreadsheet choices',async()=>{
      const service=app.get(AdminService);
      const collision='cloud\t云\ncloud\t云\t\t\t新增';
      await expect(service.importPreview({unitId,rows:collision})).rejects.toMatchObject({status:400});
      const distinct='leaf\t叶子\t\t\t新增\nleaf\t书页\t\t\t新增';
      const preview=await service.importPreview({unitId,rows:distinct});
      expect((await service.publishImport({unitId,rows:distinct,previewId:preview.previewId})).count).toBe(2);
      const items=(await service.listWords({unitId})).items;
      const first=items.find(row=>row.meaning==='叶子')!;
      await expect(service.upsertWord({...first,meaning:'书页'})).rejects.toMatchObject({status:400});
      await expect(service.importPreview({unitId,rows:'leaf\t书页\t\t\t'+first.id})).rejects.toMatchObject({status:400});
      const kept=(await service.listWords({unitId})).items;
      expect(kept.map(row=>row.meaning).sort()).toEqual(['叶子','书页','树'].sort());
    });
    it('a rollback cannot create two copies of a sense added since publication',async()=>{
      const service=app.get(AdminService);
      const rows='tree\t植物';
      const preview=await service.importPreview({unitId,rows});
      const published=await service.publishImport({unitId,rows,previewId:preview.previewId});
      await service.upsertWord({...word,id:'other-'+randomUUID(),meaning:'树'});
      await expect(service.rollbackImport(unitId,published.revision!)).rejects.toMatchObject({status:400});
      expect((await service.latestImport(unitId)).revision).toBe(published.revision);
      expect((await service.listWords({unitId})).items.map(v=>v.meaning).sort()).toEqual(['树','植物'].sort());
    });
    it('preserves spelling as a vocabulary word and skips only a real TSV header', async () => {
      const preview = (rows: string) => admin('words/import/preview').send({ unitId, rows }).expect(201);
      const lines = 'spelling\t拼写\nletter\t字母';
      for (const header of ['', 'spelling\tmeaning\n', '单词\t中文释义\n']) {
        const data = reply.words(await preview(header + lines));
        expect(data.rows.map(row => row.after.spelling)).toEqual(['spelling', 'letter']);
      }
    });
    it('requires the visible revision to remove an empty textbook, unit or unused word',async()=>{
      const service=app.get(AdminService);
      const remove=(resource:string,id:string,expectedVersion?:string)=>request(app.getHttpServer())
        .delete('/api/admin/'+resource+'/'+id).query({expectedVersion}).auth(key,{type:'bearer'});
      const tb=(await service.listTextbooks()).find(row=>row.id===altBook)!;
      const chapter=(await service.listUnits(bookId)).find(row=>row.id===otherUnit)!;
      const before=(await service.listWords({unitId})).items[0];
      const after=await service.upsertWord({...before,meaning:'校订词义'});
      const bookNow=await service.upsertTextbook({...tb,name:'校订教材'});
      const unitNow=await service.upsertUnit({...chapter,title:'校订单元'});
      for(const [resource,previous,next] of [
        ['textbooks',tb,bookNow],['units',chapter,unitNow],['words',before,after],
      ] as const){
        await remove(resource,previous.id,previous.expectedVersion).expect(400);
        await remove(resource,previous.id).expect(400);
        await remove(resource,previous.id,next.expectedVersion).expect(200);
      }
    });

    it('rejects a stale editor for a retired item instead of reporting a successful invisible edit', async () => {
      const item = { ...word,spelling:'branch',meaning:'树枝', id: 'removed-' + randomUUID() };
      await admin('words').send(item).expect(201);
      const saved=(await app.get(AdminService).listWords({unitId})).items.find(r=>r.id===item.id)!;
      const remove = () => request(app.getHttpServer()).delete('/api/admin/words/' + item.id).query({expectedVersion:saved.expectedVersion}).auth(key, { type: 'bearer' });
      await remove().expect(200);
      await admin('words').send({ ...item, meaning: '树木' }).expect(400);
      await remove().expect(404);
      expect(reply.unit(await get('units/' + unitId + '/words').expect(200)).words.map(w => w.id)).not.toContain(item.id);
    });
    it('accepts only usable practice IDs and keeps generated IDs within checkpoint limits', async () => {
      await admin('units').send({ ...unit, id: 'bad/unit' }).expect(400);
      await admin('words').send({ ...word, id: 'broken|route' }).expect(400);
      await admin('words').send({ ...word, id: 'new-word', unitId: 'missing-unit' }).expect(404);
      const id = 'u' + randomUUID().replaceAll('-', '').repeat(3) + 'x'.repeat(31);
      await admin('units').send({ ...unit, id, order: 9 }).expect(201);
      await admin('words').send({ ...word, id: undefined, unitId: id }).expect(201);
      const rows = 'leaf\t叶子';
      const preview = reply.words(await admin('words/import/preview').send({ unitId: id, rows }).expect(201));
      await admin('words/import/publish').send({ unitId: id, rows, previewId: preview.previewId }).expect(201);
      const list = reply.unit(await get('units/' + id + '/words').expect(200));
      expect(list.words).toHaveLength(2);
      for (const entry of list.words) expect(entry.id).toMatch(/^[A-Za-z0-9_.-]{1,128}$/);
    });
  });

  describe('operator workflows', () => {
    const api = () => request(app.getHttpServer());
    let superToken: string;
    const operatorId = randomUUID();
    const username = 'ops-' + randomUUID();
    const logIn = (name: string, password: string) => api().post('/api/admin/auth/login').send({ username: name, password });
    const post = (path: string, auth = superToken) => api().post('/api/admin/' + path).auth(auth, { type: 'bearer' });
    const get = (path: string, auth = superToken) => api().get('/api/admin/' + path).auth(auth, { type: 'bearer' });
    const patch = (id: string) => api().patch('/api/admin/admins/' + id).auth(superToken, { type: 'bearer' });
    const reviewed = async (id:string) =>
      (await app.get(AdminService).listAdmins()).find(row=>row.id===id)!.expectedVersion;
    beforeEach(async () => {
      const password = randomUUID();
      await app.get(PrismaService).adminUser.create({ data: {
        id: operatorId, username, passwordHash: hashPassword(password), role: 'SUPER_ADMIN',
      } });
      superToken = reply.admin(await logIn(username, password).expect(201)).token;
    });
    afterEach(async () => {
      await app.get(PrismaService).adminUser.deleteMany({ where: { id: operatorId } });
    });

    it('limits merchant references by role and keeps a review on the exact household',async()=>{
      const db=app.get(PrismaService),family=randomUUID(),other=randomUUID(),ref='QAREF-'+randomUUID();
      const employee='support-'+randomUUID(),password=randomUUID();
      await post('admins').send({username:employee,role:'SUPPORT',password}).expect(201);
      const staff=reply.admin(await logIn(employee,password).expect(201)).token;
      try {
        for (const id of [family,other]) {
          await db.parent.create({data:{id,openid:'openid-'+id,nickname:id===family?'甲户':'乙户'}});
          await db.order.create({data:{id:randomUUID(),parentId:id,status:'paid',planId:id===family?'same':family,
            outTradeNo:id===family?ref:'OTHER-'+randomUUID(),amount:1}});
        }
        const result=await get('orders?q='+ref,staff).expect(200);
        expect(result.text).toContain('甲户');
        expect(result.text).not.toContain(ref);
        const found=await post('orders/lookup',staff).send({q:ref}).expect(200);
        expect(found.text).toContain('甲户');
        expect(found.text).not.toContain(ref);
        await post('orders/lookup',staff).send({parentId:family}).expect(403);
        await post('orders/lookup').send({parentId:''}).expect(400);
        await post('orders/lookup').send({parentId:null}).expect(400);
        const checked=await post('orders/lookup').send({parentId:family}).expect(200);
        expect(checked.body).toMatchObject({total:1,items:[{parentNickname:'甲户',outTradeNo:ref}]});
        expect(checked.text).not.toContain('乙户');
        const combined=await post('orders/lookup').send({parentId:family,q:'乙户'}).expect(200);
        expect(combined.body).toMatchObject({total:0,items:[]});
        const unknown=await post('orders/lookup').send({parentId:randomUUID()}).expect(200);
        expect(unknown.body).toMatchObject({total:0,items:[]});
        const parents=await post('parents/lookup',staff).send({q:'openid-'+family}).expect(200);
        expect(parents.text).not.toContain('openid-'+family);
        expect(parents.text).not.toContain('memberUntil');
        await post('children/lookup',staff).send({q:'甲户'}).expect(200);
        await post('children/lookup',staff).send({q:['X']}).expect(400);
        await post('privacy-reviews/lookup',staff).send({q:'X'}).expect(403);
        await post('audits/lookup',staff).send({q:'X'}).expect(403);
        const logs=await db.adminAuditLog.findMany({where:{username:employee}});
        expect(logs.some(i=>i.action==='查阅历史订单'&&i.method==='POST')).toBe(true);
        expect(JSON.stringify(logs)).not.toContain(family);
        expect(JSON.stringify(logs)).not.toContain(ref);
      }finally{
        await db.order.deleteMany({where:{parentId:{in:[family,other]}}});
        await db.parent.deleteMany({where:{id:{in:[family,other]}}});
        await db.adminUser.deleteMany({where:{username:employee}});
      }
    });
    it('requires a fresh staff card after a role change, reset or reactivation',async()=>{
      const db=app.get(PrismaService),name='qa-'+randomUUID(),password=randomUUID();
      await post('admins').send({username:name,role:'SUPPORT',password}).expect(201);
      try{
        const row=await db.adminUser.findUniqueOrThrow({where:{username:name}});
        const latest=async()=>{
          const list=await get('admins').expect(200);
          expect(list.text).not.toContain('passwordHash');
          expect(list.text).not.toContain('sessionRevision');
          return (list.body as {id:string;expectedVersion:string}[]).find(i=>i.id===row.id)!.expectedVersion;
        };
        const original=await latest();
        await patch(row.id).send({role:'ADMIN',expectedVersion:original}).expect(200);
        await patch(row.id).send({role:'EDITOR',expectedVersion:original}).expect(409);
        await patch(row.id).send({enabled:false}).expect(400);
        const changed=await latest();
        await patch(row.id).send({password:randomUUID(),expectedVersion:changed}).expect(200);
        await patch(row.id).send({enabled:false,expectedVersion:changed}).expect(409);
        await patch(row.id).send({enabled:false,expectedVersion:await latest()}).expect(200);
        const disabled=await latest();
        await patch(row.id).send({enabled:true,expectedVersion:disabled}).expect(200);
        await patch(row.id).send({role:'EDITOR',expectedVersion:disabled}).expect(409);
        expect(await db.adminUser.findUnique({where:{id:row.id}})).toMatchObject({enabled:true,role:'ADMIN'});
      }finally{
        await db.adminUser.deleteMany({where:{username:name}});
      }
    });
    it('limits editorial and family support duties, logs outcomes, and invalidates all sessions',async()=>{
      const db=app.get(PrismaService), name='edition-'+randomUUID(),password=randomUUID();
      await post('admins').send({username:name,role:'EDITOR',password}).expect(201);
      try{
        const row=await db.adminUser.findUniqueOrThrow({where:{username:name}});
        const editor=reply.admin(await logIn(name,password).expect(201)).token;
        await get('textbooks',editor).expect(200);
        const metrics=await get('dashboard',editor).expect(200);
        for (const name of ['parents','children','orders','paidOrders','orderByStatus','last7Days'])
          expect(metrics.body).not.toHaveProperty(name);
        for (const path of ['parents/lookup','children/lookup','orders/lookup'])
          await post(path,editor).send({q:'示例'}).expect(403);
        await get('orders',editor).expect(403);
        await post('words/import/publish',editor).send({}).expect(403);
        const snapshot=await get('catalog-snapshot',editor).expect(200);
        const catalog=reply.snapshot(snapshot);
        expect(catalog.format).toBe('wq-catalog-v1');
        expect(catalog.items[0]).not.toHaveProperty('childId');
        await patch(row.id).send({role:'SUPPORT',expectedVersion:await reviewed(row.id)}).expect(200);
        await get('me',editor).expect(401);
        const first=reply.admin(await logIn(name,password).expect(201)).token;
        const other=reply.admin(await logIn(name,password).expect(201)).token;
        await get('orders',first).expect(200);
        await get('parents',other).expect(200);
        await post('textbooks',first).send({}).expect(403);
        await post('auth/end-sessions',first).expect(201);
        await get('me',first).expect(401);
        await get('me',other).expect(401);
        const audits=await get('audits?outcome='+encodeURIComponent('拒绝')).expect(200);
        expect(reply.audits(audits).items.some(x=>x.username===name)).toBe(true);
        expect(audits.text).not.toContain(password);
        await get('audit-retention').expect(200);
      }finally{await db.adminUser.deleteMany({where:{username:name}})}
    });

    it('paginates review tickets, claims once and records an outcome without extra transactions',async()=>{
      const db=app.get(PrismaService), tag=randomUUID().slice(0,8);
      const people=Array.from({length:101},(_,i)=>({id:tag+i,openid:tag+i,nickname:'工单样例'}));
      await db.parent.createMany({data:people});
      try{
        await db.familyCredential.createMany({data:people.map((p,i)=>({username:'case-'+p.id,secret:'fixture',parentId:p.id,reviewTicket:p.id+'-'+tag,reviewOpenedAt:new Date(1e12+i)}))});
        const list=async(page:number)=>(await get('privacy-reviews?q='+tag+'&page='+page).expect(200)).body as {reviewTicket:string}[];
        const records=[...await list(1),...await list(2),...await list(3)];
        expect(new Set(records.map(r=>r.reviewTicket)).size).toBe(101);
        const ticket=records[1].reviewTicket;
        await post('privacy-reviews/acknowledge').send({ticket}).expect(201,{updated:1});
        await post('privacy-reviews/acknowledge').send({ticket}).expect(201,{updated:0});
        await post('privacy-reviews/acknowledge').send({ticket,outcome:'已核对，仍需保留历史订单'}).expect(201,{updated:1});
        const url='privacy-reviews/'+records[0].reviewTicket+'/acknowledge';
        await post(url).send({}).expect(201,{updated:1});
        await post(url).send({}).expect(201,{updated:0});
        await post(url).send({outcome:'已核对，仍需保留历史订单'}).expect(201,{updated:1});
        expect(await db.parent.count({where:{id:{in:people.map(p=>p.id)}}})).toBe(101);
      }finally{await db.parent.deleteMany({where:{id:{in:people.map(p=>p.id)}}})}
    });

    it('removes only a reviewed revision of an unclaimed task or unowned shop draft',async()=>{
      const service=app.get(AdminService),db=app.get(PrismaService);
      const id=randomUUID(),taskId=randomUUID();
      const remove=(resource:string,id:string,expectedVersion?:string)=>api().delete('/api/admin/'+resource+'/'+id)
        .query({expectedVersion}).auth(superToken,{type:'bearer'});
      try {
        await service.upsertShop({mode:'create',id,name:'小凳子',price:23,desc:'树下的小凳子',category:'furniture',active:false,roomAction:'{}'});
        await service.upsertTask({mode:'create',id:taskId,key:taskId,title:'认一认',desc:'答题',metric:'attempts',target:1,reward:2,sort:3});
        const item=(await service.listShop()).find(row=>row.id===id)!;
        const task=(await service.listTasks()).find(row=>row.id===taskId)!;
        await service.upsertShop({...item,mode:'edit',price:21});
        await service.upsertTask({...task,mode:'edit',reward:4});
        const items=(await service.listShop()).find(row=>row.id===id)!;
        const tasks=(await service.listTasks()).find(row=>row.id===taskId)!;
        for (const [resource,previous,next] of [['shop',item,items],['tasks',task,tasks]] as const) {
          await remove(resource,previous.id,previous.expectedVersion).expect(400);
          await remove(resource,previous.id).expect(400);
          await remove(resource,previous.id,next.expectedVersion).expect(200);
        }
      } finally {
        await db.shopItem.deleteMany({where:{id}});
        await db.dailyTaskDef.deleteMany({where:{id:taskId}});
      }
    });
    it('rejects duplicate and out-of-range task settings without breaking the student task list', async () => {
      const task = { mode:'edit', id: 'view-' + randomUUID(), key: randomUUID(), title: '答题检查', desc: '练习', metric: 'attempts', target: 1, reward: 12, sort: 3 };
      const other = 'second-' + randomUUID();
      try {
        await post('tasks').send(task).expect(400);
        await post('tasks').send({...task,mode:'create'}).expect(201);
        const version=async()=> (await app.get(AdminService).listTasks()).find(r=>r.id===task.id)!.expectedVersion;
        const originalVersion=await version();
        await post('tasks').send({ ...task, expectedVersion:originalVersion, title: '完成练习' }).expect(201);
        const duplicate = await post('tasks').send({ ...task, mode:'create', id: other });
        const invalid = await post('tasks').send({ ...task, id: other, key: randomUUID(), reward: 2 ** 31 });
        expect([duplicate.status, invalid.status]).toEqual([400, 400]);
        for (const values of [{ sort: -(2 ** 31) - 1 }, { sort: 2 ** 31 }, { target: 2 ** 31 }, { key: '   ' }]) {
          await post('tasks').send({ ...task, ...values }).expect(400);
        }
        await post('tasks').send({...task,expectedVersion:originalVersion,active:false}).expect(400);
        await post('tasks').send({...task,expectedVersion:await version(),active:false}).expect(201);
        await post('tasks').send({ ...task,expectedVersion:await version(),title:'保留停用状态' }).expect(201);
        expect((await app.get(PrismaService).dailyTaskDef.findUniqueOrThrow({ where: { id: task.id } })).active).toBe(false);
        await post('shop').send({ mode:'create', id: 'example', name: '测试', category: 'outfit',
          price: 2 ** 31, desc: '', roomAction: '{}', active: false }).expect(400);
        await get('tasks').expect(200);
        expect(await app.get(PrismaService).dailyTaskDef.findUnique({ where: { id: other } })).toBeNull();
        await api().delete('/api/admin/tasks/' + task.id).query({expectedVersion:await version()}).auth(superToken, { type: 'bearer' }).expect(200);
      } finally {
        await app.get(PrismaService).dailyTaskDef.deleteMany({ where: { id: { in: [task.id, other] } } });
      }
    });

    it('preserves a redeemed outfit when an operator unlists it and changes its category',async()=>{
      const db=app.get(PrismaService),admin=app.get(AdminService),shop=app.get(ShopService);
      const parentId=randomUUID(),childId=randomUUID(),id='outfit-mint';
      const item=await db.shopItem.findUniqueOrThrow({where:{id}});
      const live=async()=>({...item,mode:'edit',expectedVersion:(await admin.listShop()).find(i=>i.id===id)!.expectedVersion});
      await db.parent.create({data:{id:parentId,openid:parentId,nickname:'测试',children:{create:{id:childId,grade:3,nickname:'测试'}}}});
      try {
        await db.inventoryItem.create({data:{childId,itemId:id,equipped:true}});
        await post('shop').send({...await live(),category:'decor',active:false}).expect(400);
        await post('shop').send({...await live(),active:false}).expect(201);
        expect((await shop.listInventory(childId)).items[0]).toMatchObject({usable:true,equipped:true,category:'outfit'});
        await db.shopItem.update({where:{id},data:{category:'decor'}});
        expect((await admin.listShop()).find(i=>i.id===id)).toMatchObject({boundCategory:'outfit',supported:false});
        await post('shop').send({...await live(),active:true}).expect(201);
        expect((await shop.listInventory(childId)).items[0].usable).toBe(true);
      } finally {
        await db.parent.delete({where:{id:parentId}});
        await db.shopItem.update({where:{id},data:item});
      }
    });

    it('keeps invisible task and shop labels off a child’s screen',async()=>{
      const id=randomUUID(),db=app.get(PrismaService);
      try {
        const task={mode:'create',id,key:id,metric:'attempts',title:'学习任务',desc:'',target:3,reward:0,sort:0};
        await post('tasks').send({...task,title:'\u200b\u3164'}).expect(400);
        await post('tasks').send({...task,id:'图/书'}).expect(400);
        await post('tasks').send({...task,desc:'\u202e隐藏'}).expect(400);
        await post('tasks').send({...task,title:'听一听 🌱'}).expect(201);
        const item={mode:'create',id,active:false,name:'灯',desc:'',category:'decor',roomAction:'{}',price:8};
        await post('shop').send({...item,name:'\u200c'}).expect(400);
        await post('shop').send({...item,id:'灯\u200b'}).expect(400);
        await post('shop').send({...item,category:'obsolete'}).expect(400);
        await post('shop').send({...item,name:'萤火虫 🐞'}).expect(201);
      } finally {
        await db.dailyTaskDef.deleteMany({where:{key:id}});
        await db.shopItem.deleteMany({where:{id:{in:[id,'灯\u200b']}}});
      }
    });

    it('preserves an explicitly hidden product when changing only its name or price', async () => {
      const db = app.get(PrismaService);
      const item = await db.shopItem.findUniqueOrThrow({ where: { id: 'outfit-mint' } });
      const { id, category, price, name, desc, roomAction } = item;
      const input = { mode:'edit', id, category, price, name, desc, roomAction };
      const current=async()=>({...input,expectedVersion:(await app.get(AdminService).listShop()).find(x=>x.id===id)!.expectedVersion});
      try {
        await post('shop').send({ ...await current(), active: false }).expect(201);
        await post('shop').send({ ...await current(), price: price + 1 }).expect(201);
        expect(await db.shopItem.findUniqueOrThrow({ where: { id } })).toMatchObject({ active: false, price: price + 1 });
        await post('shop').send({ ...await current(), active: true }).expect(201);
        expect((await db.shopItem.findUniqueOrThrow({ where: { id } })).active).toBe(true);
      } finally {
        await db.shopItem.update({ where: { id }, data: { active: item.active, price, roomAction } });
      }
    });

    it('enforces the same length limits for new and reset administrator passwords', async () => {
      const name='staff-' + randomUUID();
      const db=app.get(PrismaService);
      const draft={username:name,role:'EDITOR'};
      try {
        const invalid=[' '.repeat(16),randomUUID().slice(0,14),'x'.repeat(129),'🍀'.repeat(8)];
        for (const password of invalid) await post('admins').send({...draft,password}).expect(400);
        const first=randomUUID().slice(0,15);
        await post('admins').send({...draft,password:first}).expect(201);
        const row=await db.adminUser.findUniqueOrThrow({where:{username:name}});
        for (const password of invalid) await patch(row.id).send({password,expectedVersion:await reviewed(row.id)}).expect(400);
        await logIn(name,first).expect(201);
        const updated=randomUUID().repeat(4).slice(0,128);
        await patch(row.id).send({password:updated,expectedVersion:await reviewed(row.id)}).expect(200);
        await logIn(name,updated).expect(201);
      } finally {
        await db.adminUser.deleteMany({where:{username:name}});
      }
    });

    it('normalizes staff names before validation and handles simultaneous creation without a server error', async () => {
      const name = 'operator-' + randomUUID();
      const data = { username: name, role: 'ADMIN', password: randomUUID() };
      const empty = await post('admins').send({ ...data, username: '   ' });
      for(const impossible of ['\u2800\u3164\u200b','运营\u202e部','讲师\u200c组'])
        await post('admins').send({...data,username:impossible}).expect(400);
      const created = await Promise.all([post('admins').send(data), post('admins').send({ ...data, username: '  ' + name + '  ' })]);
      const duplicate = await post('admins').send({ ...data, username: ' ' + name });
      expect([empty.status, duplicate.status, ...created.map(r => r.status).sort()]).toEqual([400, 400, 201, 400]);
      expect(await app.get(PrismaService).adminUser.count({ where: { username: name } })).toBe(1);
    });

    it('limits staff access, issues exactly one adjustment and revokes access when disabled', async () => {
      const db = app.get(PrismaService);
      const name = 'assistant-' + randomUUID(), password = randomUUID();
      const created = await post('admins').send({ username: name, role: 'ADMIN', password }).expect(201);
      expect(created.text).not.toContain(password);
      expect(created.text).not.toContain('passwordHash');
      const operator = await db.adminUser.findUniqueOrThrow({ where: { username: name } });
      const agent = reply.admin(await logIn(name, password).expect(201)).token;
      await get('admins', agent).expect(403);
      await get('audits', agent).expect(403);
      await post('tasks', agent).send({}).expect(403);
      await post('shop', agent).send({}).expect(403);
      await patch(operatorId).send({ enabled: false,expectedVersion:await reviewed(operatorId) }).expect(400);
      await patch(operatorId).send({ role: 'ADMIN',expectedVersion:await reviewed(operatorId) }).expect(400);
      const family = reply.browser(await api().post('/api/auth/browser').send({}).expect(201));
      const newChild = reply.child(await api().post('/api/children').auth(family.token, { type: 'bearer' })
        .send({ nickname: '积分核对', grade: 1 }).expect(201));
      const path = 'wallets/' + newChild.id + '/credit';
      const credit = { eventId: 'qa-' + randomUUID(), amount: 7, reason: '重复回执核对' };
      await post(path, agent).send(credit).expect(403);
      await post(path).send(credit).expect(201, { balance: 7, applied: true, delta: 7 });
      const exact={...credit,childId:newChild.id};
      await post('wallets/credit',agent).send(exact).expect(403);
      await post('wallets/manual',agent).send(exact).expect(403);
      await post('wallets/credit').send({...exact,eventId:undefined}).expect(400);
      await post('wallets/credit').send({...exact,reason:'\u200b'}).expect(400);
      await post('wallets/credit').send(exact).expect(201, { balance: 7, applied: false, delta: 7 });
      const history=await post('wallets/manual').send(exact).expect(200);
      expect(history.body).toMatchObject({items:[{delta:7,eventId:credit.eventId}]});
      await post('wallets/manual').send({...exact,amount:2147483648}).expect(400);
      await post(path).send(credit).expect(201, { balance: 7, applied: false, delta: 7 });
      await post(path).send({ ...credit, amount: 8 }).expect(409);
      expect(await db.walletLedger.count({ where: { childId: newChild.id } })).toBe(1);
      const result = await get('children?q=' + encodeURIComponent('积分核对') + '&pageSize=999', agent).expect(200);
      expect(result.text).toContain(newChild.id);
      expect(result.text).toContain('"pageSize":100');
      await get('dashboard',agent).expect(200);
      await get('orders?status=pending',agent).expect(200);
      await get('parents?page=1&pageSize=3',agent).expect(200);
      await get('shop',agent).expect(200);
      const audit = await get('audits?q=' + encodeURIComponent(username)).expect(200);
      expect(audit.text).not.toContain(password);
      await patch(operator.id).send({ enabled: false,expectedVersion:await reviewed(operator.id) }).expect(200);
      await get('me', agent).expect(401);
      await logIn(name, password).expect(401);
    });
  });

  afterAll(() => {
    if (existsSync(dbPath)) unlinkSync(dbPath);
    rmdirSync(dir);
  });
});
