import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { DataStore } from '../src/store/data.store';
import { ChildrenService } from '../src/children/children.service';
import { RemindersService } from '../src/reminders/reminders.service';
import { shanghaiDate } from '../src/common/day';
import { reply } from './response';

describe('Family plans, pacing and shared reminders', () => {
  const backend = join(__dirname, '..');
  const directory = mkdtempSync(join(backend, 'prisma', '.family-plan-'));
  let app: INestApplication<App>;
  const api = () => request(app.getHttpServer());
  const auth = { username: 'plan-' + randomBytes(7).toString('hex'), password: randomUUID(), guardianConsent: 'children-v1' };
  let token: string;
  let grant: string;
  const post = (path: string) => api().post('/api/' + path).auth(token, { type: 'bearer' }).set('X-Guardian-Grant', grant);
  const get = (path: string, bearer = token) => api().get('/api/' + path).auth(bearer, { type: 'bearer' });

  beforeAll(async () => {
    const file = join(directory, 'plan.db');
    process.env.DATABASE_URL = 'file:' + file.replaceAll('\\', '/');
    process.env.AUTH_SECRET = randomBytes(32).toString('hex');
    process.env.WECHAT_DEV_LOGIN = '1';
    process.env.REMINDER_DAILY_SCHEDULER = '0';
    writeFileSync(file, '', { flag: 'wx' });
    execFileSync(process.execPath, [join(backend, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'], { cwd: backend, env: process.env });
    const fixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = fixture.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    token = reply.family(await api().post('/api/auth/family/register').send(auth).expect(201)).token;
    const response = await api().post('/api/auth/guardian/unlock').auth(token,{ type:'bearer' }).send(auth).expect(201);
    const data: unknown = response.body;
    if (!data || typeof data !== 'object' || !('grant' in data) || typeof data.grant !== 'string') throw Error('Missing guardian grant');
    grant = data.grant;
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(join(directory, 'plan.db' + suffix), { force: true });
    rmdirSync(directory);
  });

  it('also validates plans called directly by the offline trial before reading or writing the store',async()=>{
    const service=app.get(ChildrenService);
    const owner={id:'offline-owner',nickname:'体验',openid:'offline',currentChildId:'first',authRevision:1};
    for(const n of [-1,0,1.1,31,Infinity,NaN]){
      await expect(service.create(owner,{grade:1,nickname:'小豆',newWordsPerDay:n})).rejects.toMatchObject({status:400});
      await expect(service.updateGoal(owner,'first',{newWordsPerDay:n})).rejects.toMatchObject({status:400});
    }
    await expect(service.updateGoal(owner,'first',{newWordsPerDay:8,expectedPaceWithReviews:true})).rejects.toMatchObject({status:400});
    await expect(service.updateGoal(owner,'first',{newWordsPerDay:8,expectedNewWordsPerDay:5})).rejects.toMatchObject({status:400});
    await expect(service.updateGoal(owner,'first',{newWordsPerDay:8,reviewLimitPerDay:0,expectedReviewLimitPerDay:40})).rejects.toMatchObject({status:400});
  });

  it('retains previous creation receipts and rejects conflicting new pacing choices', async () => {
    const form = { nickname: '晴晴', grade: 3, requestId: randomUUID(), textbookId: 'pep-g3a-v1' };
    for(const nickname of ['\u200b\u200d','\u2800','小\u202e名','花'.repeat(13)])
      await post('children').send({...form,nickname}).expect(400);
    const legacy = reply.child(await post('children').send(form).expect(201));
    const replay = reply.child(await post('children').send({ ...form, paceWithReviews: true }).expect(201));
    expect(replay).toMatchObject({ id: legacy.id, paceWithReviews: false, replayed: true });
    const next = { ...form, requestId: randomUUID(), paceWithReviews: true };
    const child = reply.child(await post('children').send(next).expect(201));
    expect(child.paceWithReviews).toBe(true);
    await post('children').send({ ...next, paceWithReviews: false }).expect(409);
    await post('children').send({ ...next, paceWithReviews: 'false' }).expect(400);
    const secondDevice = reply.family(await api().post('/api/auth/family/login').send(auth).expect(201)).token;
    const plan = async () => reply.progress(await get('study/continuity', secondDevice).expect(200)).plan;
    expect(await plan()).toEqual({ textbookId: form.textbookId, newWordsPerDay: 10, paceWithReviews: true, reviewLimitPerDay:40 });
    await post('children/' + child.id + '/textbook').send({ textbookId: 'pep-g3b-v1' }).expect(201);
    await post('children/' + child.id + '/daily-goal').send({ newWordsPerDay: 1 }).expect(201);
    expect(await plan()).toEqual({ textbookId: 'pep-g3b-v1', newWordsPerDay: 1, paceWithReviews: true, reviewLimitPerDay:40 });
    const url='children/'+child.id+'/daily-goal';
    const draft={newWordsPerDay:1,reviewLimitPerDay:6,expectedReviewLimitPerDay:40,expectedNewWordsPerDay:1,expectedPaceWithReviews:true};
    for(const limit of [null, -1, 41, 3.5, '4'])await post(url).send({...draft,reviewLimitPerDay:limit}).expect(400);
    await post(url).send({...draft,expectedReviewLimitPerDay:undefined}).expect(400);
    await post(url).send({...draft,expectedNewWordsPerDay:undefined,expectedPaceWithReviews:undefined}).expect(400);
    await post(url).send(draft).expect(201);
    await post(url).send(draft).expect(201);
    expect(await plan()).toMatchObject({reviewLimitPerDay:6});
    await post(url).send({...draft,reviewLimitPerDay:4}).expect(409);
    await post(url).send({newWordsPerDay:5}).expect(201);
    expect(await plan()).toMatchObject({reviewLimitPerDay:6,newWordsPerDay:5});
    await post(url).send({...draft,newWordsPerDay:5,expectedNewWordsPerDay:5,
      expectedReviewLimitPerDay:6,reviewLimitPerDay:0}).expect(201);
    expect(await plan()).toMatchObject({reviewLimitPerDay:0});
    expect(reply.today(await get('study/today',secondDevice).expect(200))).toMatchObject({
      reviewLimit:0,reviewRemaining:0,child:{id:child.id,reviewLimitPerDay:0},
    });
  });

  it('rejects unreadable device names, preserves the label and allows explicit removal',async()=>{
    const active = reply.devices(await get('auth/devices').expect(200)).items.find(item=>item.current);
    if(!active)throw Error('Missing current family session');
    const set=(alias:string)=>post('auth/devices/'+active.id+'/alias').send({alias});
    await set('书房平板').expect(201);
    for (const alias of ['\u200B','\u2800','平板\u202e','\u2069']) await set(alias).expect(400);
    const current=async()=>reply.devices(await get('auth/devices').expect(200)).items.find(item=>item.current);
    expect((await current())?.alias).toBe('书房平板');
    await set('').expect(201);
    expect((await current())?.alias).toBeNull();
  });

  it('preserves this login when a guardian removes the other sessions with an exact list confirmation', async () => {
    const credentials={...auth,username:'lost-'+randomUUID().slice(0,10)};
    const signed=reply.family(await api().post('/api/auth/family/register').send(credentials).expect(201));
    const parentId=signed.user.id;
    const db=app.get(PrismaService);
    const active=await db.familyDevice.findFirstOrThrow({where:{parentId}});
    const second=reply.family(await api().post('/api/auth/family/login').send(credentials).expect(201));
    const list=async()=>{
      const response=await get('auth/devices',signed.token).expect(200);
      const state=response.body as {selection:string;total:number;nextCursor?:string};
      expect(state.selection).toMatch(/^[a-f0-9]{64}$/);
      return state;
    };
    const revoke=(selection:string,password=credentials.password)=>api().post('/api/auth/devices/revoke-others')
      .auth(signed.token,{type:'bearer'}).send({selection,username:credentials.username,password});
    const first=await list();
    expect(first.total).toBe(2);
    await revoke(first.selection,randomUUID()).expect(403);
    await revoke('missing').expect(400);
    await get('auth/devices',second.token).expect(200);
    const rows=Array.from({length:52},()=>({id:randomUUID(),parentId,revision:active.revision,name:'旧平板',
      expiresAt:new Date(Date.now()+600_000)}));
    await db.familyDevice.createMany({data:rows});
    // A new login between the display and confirmation must not be signed out.
    await revoke(first.selection).expect(409);
    const changed=await list();
    expect(changed.total).toBe(54);
    expect(changed.nextCursor).toBeTruthy();
    await revoke(changed.selection).expect(201,{revoked:53});
    await revoke(changed.selection).expect(201,{revoked:0});
    await get('auth/devices',second.token).expect(401);
    expect((await list()).total).toBe(1);
    await get('auth/devices',token).expect(200);
    const replacement=reply.family(await api().post('/api/auth/family/login').send(credentials).expect(201));
    await revoke(changed.selection).expect(409);
    await get('auth/devices',replacement.token).expect(200);
  });

  it('blocks stale, mismatched and unavailable subscription confirmations without consuming the family consent',async()=>{
    const saved=process.env;
    const db=app.get(PrismaService),getSetting=async()=>reply.reminder(await get('reminders/status').expect(200));
    const current=reply.family(await api().post('/api/auth/family/login').send(auth).expect(201));
    const where={id:current.user.id};
    const before=await db.parent.findUniqueOrThrow({where});
    const previously=await db.reminderSetting.findUnique({where:{parentId:where.id}});
    try{
      process.env={...saved,NODE_ENV:'production',WECHAT_SECRET:'',WECHAT_APPID:'',WECHAT_SUBSCRIBE_TEMPLATE_ID:' ',WECHAT_DEV_LOGIN:'0'};
      await db.parent.update({where,data:{openid:'qa-wechat-'+randomUUID()}});
      const first=await getSetting();
      expect(first.templateConfigured).toBe(false);
      const accept=(data:Record<string,unknown>)=>post('reminders/accept').send(data);
      await accept({templateId:'fixture',expectedVersion:first.version}).expect(503);
      await api().post('/api/auth/wechat').send({code:'simulated',guardianConsent:'children-v1'}).expect(503);
      expect((await getSetting()).version).toBe(first.version);
      // Simulated credentials only. No external request occurs during the confirmation.
      process.env.WECHAT_APPID='test-app';
      process.env.WECHAT_SECRET='synthetic-only';
      process.env.WECHAT_SUBSCRIBE_TEMPLATE_ID='fixture';
      expect(await getSetting()).toMatchObject({mode:'wechat',subscriptionTemplate:'fixture'});
      await accept({expectedVersion:first.version}).expect(409);
      await accept({templateId:'old-template',expectedVersion:first.version}).expect(409);
      await accept({templateId:'fixture',expectedVersion:-1}).expect(400);
      await accept({templateId:'fixture'}).expect(409);
      expect((await getSetting()).version).toBe(first.version);
      const ok=reply.reminder(await accept({templateId:'fixture',expectedVersion:first.version}).expect(201));
      expect(ok).toMatchObject({enabled:true,accepted:true});
      await accept({templateId:'fixture',expectedVersion:first.version}).expect(409);
      expect((await getSetting()).version).toBe(ok.version);
    }finally{
      process.env=saved;
      await db.parent.update({where,data:{openid:before.openid}});
      const reminder={parentId:where.id};
      if(previously)await db.reminderSetting.update({where:reminder,data:previously});
      else await db.reminderSetting.deleteMany({where:reminder});
    }
  });

  it('promotes one grade without resetting old activity or duplicating the child on retry', async () => {
    const original = reply.child(await post('children').send({
      nickname:'小乔',grade:3,textbookId:'pep-g3a-v1',paceWithReviews:true,newWordsPerDay:12,
    }).expect(201));
    const endpoint = 'children/' + original.id + '/textbook';
    const childId = original.id;
    const db = app.get(PrismaService);
    const word = await db.word.findFirstOrThrow({
      where: { unit: { textbookId:'pep-g3a-v1' }, retired:false },
    });
    const oldReview = await db.reviewState.create({ data:{ childId,wordId:word.id,nextReviewAt:new Date(0),box:4 } });
    await db.studyAttempt.create({data:{id:randomUUID(),childId,wordId:word.id,correct:true,day:shanghaiDate()}});
    await db.wallet.create({data:{childId,balance:38}});
    const next = { textbookId:'pep-g4a-v1', promoteFromGrade:3,expectedTextbookId:original.textbookId };
    await post(endpoint).send({textbookId:next.textbookId}).expect(400);
    await post(endpoint).send({...next, textbookId:'pep-g5a-v1'}).expect(400);
    await post(endpoint).send({...next,expectedTextbookId:'pep-g3b-v1'}).expect(409);
    await api().post('/api/'+endpoint).auth(token,{type:'bearer'}).send(next).expect(403);
    const saved = reply.child(await post(endpoint).send(next).expect(201));
    expect(saved).toEqual({...original, grade:4,textbookId:next.textbookId,previousGrade:3,previousBook:original.textbookId});
    expect(reply.child(await post(endpoint).send(next).expect(201))).toEqual(saved);
    const back = reply.review(await get('study/review').expect(200));
    expect(back.words.map(w=>w.id)).toContain(word.id);
    expect(await db.reviewState.findUniqueOrThrow({where:{childId_wordId:{childId,wordId:word.id}}})).toEqual(oldReview);
    expect(await db.studyAttempt.count({where:{childId}})).toBe(1);
    expect((await db.wallet.findUniqueOrThrow({where:{childId}})).balance).toBe(38);
    expect(reply.report(await get('reports/weekly').expect(200)).studiedCount).toBe(1);
    expect(reply.children(await get('children').expect(200)).items.filter(item=>item.id===childId)).toHaveLength(1);
  });

  it('can undo a promotion when the family still has a legacy demo book id on disk', async()=>{
    const db=app.get(PrismaService);
    const original=reply.child(await post('children').send({nickname:'下册回访',grade:3}).expect(201));
    const previous='pep-g3b-v1';
    await db.child.update({where:{id:original.id},data:{textbookId:'demo-g3b'}});
    const endpoint='children/'+original.id+'/textbook';
    const next=reply.child(await post(endpoint).send({textbookId:'pep-g4a-v1',promoteFromGrade:3,expectedTextbookId:previous}).expect(201));
    await post(endpoint).send({textbookId:'pep-g3a-v1',undoPromotion:true,fromTextbookId:next.textbookId}).expect(409);
    const back=reply.child(await post(endpoint).send({textbookId:next.previousBook,undoPromotion:true,fromTextbookId:next.textbookId}).expect(201));
    expect(back).toMatchObject({id:original.id,grade:3,textbookId:previous});
    expect(next.previousBook).toBe(previous);
  });

  it('checks all siblings at the saved Shanghai time and does not consume consent during previews', async () => {
    const pendingBefore = reply.reminder(await get('reminders/status').expect(200)).unstudiedCount;
    const childA = reply.child(await post('children').send({ nickname: '家长测试甲', grade: 1 }).expect(201));
    const childB = reply.child(await post('children').send({ nickname: '家长测试乙', grade: 3 }).expect(201));
    const first = reply.reminder(await get('reminders/status').expect(200));
    const db = app.get(PrismaService);
    const day = shanghaiDate();
    const word = await db.word.findFirstOrThrow({where:{retired:false}});
    const family = reply.children(await get('children').expect(200));
    const study = (childId: string) => db.studyAttempt.create({ data: {id:randomUUID(),childId,wordId:word.id,correct:true,day} });
    for (const {id} of family.items) if(id !== childA.id) await study(id);
    expect(first.unstudiedCount).toBe(pendingBefore + 2);
    expect(family.currentChildId).toBe(childB.id);
    await post('reminders/enabled').send({reminderTime:'22:72'}).expect(400);
    await post('reminders/enabled').send({enabled:true,expectedVersion:null}).expect(400);
    const defaultPreview=reply.preview(await post('reminders/preview').send({}).expect(201));
    expect(defaultPreview.reason).toContain('北京时间 20:00');
    expect(defaultPreview.reason).toContain('22:00 后不再发送');
    await post('reminders/enabled').send({}).expect(400);
    const chosen = reply.reminder(await post('reminders/enabled').send({reminderTime:'19:30'}).expect(201));
    expect(chosen).toMatchObject({enabled:false,studiedToday:true,unstudiedCount:1,reminderTime:'19:30'});
    await post('reminders/accept').send({expectedVersion:chosen.version}).expect(201);
    const secondDevice = reply.family(await api().post('/api/auth/family/login').send(auth).expect(201)).token;
    expect(reply.reminder(await get('reminders/status',secondDevice).expect(200)).reminderTime).toBe('19:30');
    const reminder = app.get(RemindersService);
    const batch = (time:string) => reminder.runDailyCheck(() => new Date(day + 'T'+time+':00+08:00'));
    expect(await batch('19:29')).toMatchObject({mock:0,skipped:1});
    expect(await batch('19:30')).toMatchObject({mock:1,sent:0});
    expect(await batch('22:00')).toMatchObject({mock:0,skipped:1});
    const preview = reply.preview(await post('reminders/preview').send({}).expect(201));
    expect(preview.reason).toContain('1 个孩子');
    expect(preview.reason).toContain('北京时间 19:30');
    expect(preview.reason).not.toContain('合发一条提醒');
    expect(preview.reason).not.toContain(childA.nickname);
    expect(reply.reminder(await get('reminders/status').expect(200))).toMatchObject({accepted:true,lastSentDay:null});
    await study(childA.id);
    expect(await batch('19:30')).toMatchObject({mock:0,skipped:1});
    const original = await db.child.findUniqueOrThrow({where:{id:childA.id}});
    expect(await db.reminderLog.count()).toBe(0);
    expect((await db.reminderSetting.findUniqueOrThrow({where:{parentId:original.parentId}})).enabled).toBe(true);
  });
  it('an older scan cannot consume a later consent for the same reminder time', async () => {
    const child = reply.child(await post('children').send({nickname:'延迟提醒',grade:2}).expect(201));
    const db = app.get(PrismaService);
    const store = app.get(DataStore);
    const {parentId} = await db.child.findUniqueOrThrow({where:{id:child.id}});
    const parent = await db.parent.findUniqueOrThrow({where:{id:parentId}});
    const env = process.env;
    const sent: string[] = [];
    const original = await store.saveReminderChoice(parentId,{enabled:true,accepted:true,reminderTime:'20:00'});
    const provider = jest.spyOn(globalThis,'fetch').mockImplementation(async input => {
      const url=input instanceof Request ? input.url : String(input);
      if(url.includes('/cgi-bin/token?')) {
        const closed=await store.saveReminderChoice(parentId,{enabled:false,accepted:false},original.version);
        await store.saveReminderChoice(parentId,{enabled:true,accepted:true},closed.version);
        return Response.json({access_token:'synthetic'});
      }
      sent.push('attempted');
      return Response.json({errcode:0});
    });
    try {
      process.env={...env, WECHAT_APPID:'fixture',WECHAT_SECRET:'fixture',WECHAT_SUBSCRIBE_TEMPLATE_ID:'fixture',WECHAT_DEV_LOGIN:'0'};
      await db.parent.update({where:{id:parentId},data:{openid:'reminder-'+randomUUID()}});
      const result=await new RemindersService(store).runDailyCheck(()=>new Date(shanghaiDate()+'T21:00:00+08:00'));
      expect(result.failed).toBe(0);
      expect(sent).toHaveLength(0);
      expect(await store.getReminder(parentId)).toMatchObject({enabled:true,accepted:true,version:original.version+2});
    } finally {
      process.env=env;
      provider.mockRestore();
      await db.parent.update({where:{id:parentId},data:{openid:parent.openid}});
      await store.saveReminderChoice(parentId,{enabled:false,accepted:false});
    }
  });
  it('does not send twice after an uncertain receipt and a second consent on the same day', async () => {
    const child = reply.child(await post('children').send({nickname:'待提醒',grade:1}).expect(201));
    const db = app.get(PrismaService);
    const {parentId} = await db.child.findUniqueOrThrow({where:{id:child.id}});
    const before = await db.parent.findUniqueOrThrow({where:{id:parentId}});
    const keys = ['WECHAT_APPID','WECHAT_SECRET','WECHAT_SUBSCRIBE_TEMPLATE_ID','WECHAT_DEV_LOGIN'];
    const prior = keys.map(key => process.env[key]);
    const attempted:string[]=[];
    const requestMock = jest.spyOn(globalThis,'fetch').mockImplementation((input, options)=>{
      const url = input instanceof Request ? input.url : input.toString();
      if (url.includes('/cgi-bin/token?')) return Promise.resolve(Response.json({access_token:'no-network'}));
      if (url.includes('/message/subscribe/send?') && typeof options?.body==='string') attempted.push(options.body);
      return Promise.reject(new Error('Lost confirmation'));
    });
    try {
      await db.parent.update({where:{id:parentId},data:{openid:'synthetic-'+randomUUID()}});
      Object.assign(process.env,{WECHAT_APPID:'synthetic',WECHAT_SECRET:'synthetic',WECHAT_DEV_LOGIN:'0',WECHAT_SUBSCRIBE_TEMPLATE_ID:'synthetic'});
      const run = () => app.get(RemindersService).runDailyCheck(() => new Date(shanghaiDate()+'T21:30:00+08:00'));
      const beforeClosing=reply.reminder(await get('reminders/status').expect(200));
      const disabled=reply.reminder(await post('reminders/enabled').send({enabled:false}).expect(201));
      await post('reminders/accept').send({expectedVersion:beforeClosing.version}).expect(409);
      expect(reply.reminder(await get('reminders/status').expect(200)).enabled).toBe(false);
      await post('reminders/accept').send({expectedVersion:disabled.version}).expect(201);
      expect((await run()).failed).toBe(1);
      await post('reminders/accept').send({}).expect(201);
      expect((await run()).skipped).toBe(1);
      expect(attempted).toHaveLength(1);
      expect(attempted[0]).not.toContain(child.nickname);
      expect(await db.reminderLog.count({where:{parentId,status:'failed'}})).toBe(1);
    } finally {
      requestMock.mockRestore();
      keys.forEach((key,index)=>{ if(prior[index]===undefined) delete process.env[key]; else process.env[key]=prior[index]; });
      await db.parent.update({where:{id:parentId},data:{openid:before.openid}});
    }
  });

  it('visits each due family once across SQLite pages, even as delivered rows disappear',async()=>{
    const db=app.get(PrismaService), store=app.get(DataStore);
    const parents=Array.from({length:258},(_,n)=>({id:'paged-'+n,openid:'dev_paged_'+n,nickname:'批次'}));
    await db.parent.createMany({data:parents});
    await db.reminderSetting.createMany({data:parents.map(p=>({parentId:p.id,enabled:true,reminderTime:'19:30'}))});
    const day=shanghaiDate();
    let page=await store.reminderBatch(day,'20:30');
    const visits:string[]=[];
    while(page.rows.length){
      expect(page.rows.length).toBeLessThanOrEqual(128);
      expect(Object.keys(page.rows[0])).toEqual(['parentId']);
      const ids=page.rows.map(row=>row.parentId).filter(id=>id.startsWith('paged-'));
      visits.push(...ids);
      await db.reminderSetting.updateMany({where:{parentId:{in:ids}},data:{lastSentDay:day}});
      if(!page.next)break;
      page=await store.reminderBatch(day,'20:30',page.next);
    }
    expect(visits.sort()).toEqual(parents.map(p=>p.id).sort());
    expect((await store.reminderBatch(day,'22:00')).rows).toHaveLength(0);
  });
});
