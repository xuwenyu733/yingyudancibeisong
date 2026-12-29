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
import { DataStore } from '../src/store/data.store';
import { AuthService } from '../src/auth/auth.service';

describe('Guardian interrupted erasure (e2e)', () => {
  let app: INestApplication<App>;
  const directory = mkdtempSync(join(__dirname, '..', 'prisma', '.e2e-privacy-'));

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


  function credentials() {
    return { username:'privacy-'+randomBytes(6).toString('hex'), password:randomUUID() };
  }
  const gate = 'children-v1';
  function roomReply(childId:string) {
    return async (_url:unknown,options?:RequestInit)=>{
      const auth=new Headers(options?.headers).get('Authorization') || '';
      expect(auth).toMatch(/^RoomGuardian [0-9a-f]{64}$/);
      const intent={childId,eraseRoom:true};
      expect(options?.redirect).toBe('error');
      expect(JSON.parse(options?.body as string)).toEqual(intent);
      const confirm=()=>request(app.getHttpServer()).post('/api/auth/room-approval').set('Authorization',auth).send(intent);
      await confirm().expect(201,{childId});
      await confirm().expect(403);
      return Response.json({childId,ok:true,roomErased:true});
    };
  }
  async function family() {
    const login=credentials();
    const api=request(app.getHttpServer());
    const user=reply.family(await api.post('/api/auth/family/register').send({...login,guardianConsent:gate}).expect(201));
    const post=(path:string, token=user.token)=>api.post('/api/'+path).auth(token,{type:'bearer'});
    const child=reply.child(await post('children').send({nickname:'小麦',grade:3}).expect(201));
    return {login,api,post,user,child};
  }

  it('keeps trial logins out of production without blocking a bound family',async()=>{
    const api=request(app.getHttpServer()),env=process.env;
    const testLogin=reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const dev=await api.post('/api/auth/wechat').send({guardianConsent:gate,code:randomUUID()}).expect(201);
    const bound=reply.browser(await api.post('/api/auth/browser').send({}).expect(201));
    const linked=reply.family(await api.post('/api/auth/family/bind').auth(bound.token,{type:'bearer'})
      .send({...credentials(),guardianConsent:gate}).expect(201));
    const list=(token:string)=>api.get('/api/children').auth(token,{type:'bearer'});
    try {
      process.env={...env,NODE_ENV:'production'};
      await api.post('/api/auth/browser').send({}).expect(503);
      await list(testLogin.token).expect(401);
      await list(dev.body.token as string).expect(401);
      await list(linked.token).expect(200);
    } finally { process.env=env; }
  });

  it('keeps upstream WeChat login diagnostics out of family responses',async()=>{
    const env=process.env,api=request(app.getHttpServer());
    const diagnostic='simulated-provider-reference';
    const mock=jest.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({errcode:40029,errmsg:diagnostic}));
    try {
      process.env={...env,WECHAT_DEV_LOGIN:'0',WECHAT_APPID:'fixture',WECHAT_SECRET:'fixture'};
      const response=await api.post('/api/auth/wechat').send({guardianConsent:gate,code:randomUUID()}).expect(401);
      expect(response.text).not.toContain(diagnostic);
      expect(mock.mock.calls[0]?.[1]?.redirect).toBe('error');
      expect(mock.mock.calls[0]?.[1]?.signal).toBeDefined();
    } finally {mock.mockRestore();process.env=env;}
  });

  it('does not create a family on an ambiguous provider response',async()=>{
    const env=process.env,api=request(app.getHttpServer()),db=app.get(PrismaService);
    const openid='synthetic-'+randomUUID();
    const mock=jest.spyOn(globalThis,'fetch')
      .mockResolvedValueOnce(Response.json({openid},{status:503}))
      .mockResolvedValueOnce(Response.json({openid,errcode:40029}))
      .mockResolvedValueOnce(Response.json(null))
      .mockResolvedValueOnce(Response.json({openid}));
    try {
      process.env={...env,WECHAT_DEV_LOGIN:'0',WECHAT_APPID:'fixture',WECHAT_SECRET:'fixture'};
      const login=()=>api.post('/api/auth/wechat').send({guardianConsent:gate,code:randomUUID()});
      await login().expect(503);
      await login().expect(401);
      await login().expect(503);
      expect(await db.parent.count({where:{openid}})).toBe(0);
      const response=await login().expect(201);
      await api.get('/api/children').auth(response.body.token as string,{type:'bearer'}).expect(200);
      expect(await db.parent.count({where:{openid}})).toBe(1);
    } finally {mock.mockRestore();process.env=env;}
  });

  it('rechecks guardian consent for an open room and a reminder already in the queue',async()=>{
    const {api,user}=await family();
    const db=app.get(PrismaService), store=app.get(DataStore);
    const parentId=user.user.id;
    const binding=await api.get('/api/children').auth(user.token,{type:'bearer'}).set('X-Room-Binding','1').expect(200);
    const check=()=>api.post('/api/auth/room-status').set('Authorization','RoomCheck '+binding.headers['x-room-binding']).send({});
    await check().expect(201,{active:true});
    const saved=await store.saveReminderChoice(parentId,{enabled:true,accepted:true,reminderTime:'19:00'});
    await db.familyCredential.update({where:{parentId},data:{consentVersion:'previous'}});
    await api.get('/api/children').auth(user.token,{type:'bearer'}).expect(401);
    await check().expect(401);
    expect(await store.claimReminder(parentId,'2026-12-29','19:00',saved.version)).toBeUndefined();
    expect(await store.getReminder(parentId)).toMatchObject({accepted:true,version:saved.version});
    expect(await db.reminderLog.count({where:{parentId}})).toBe(0);
  });

  it('does not claim a reminder using an old notice, even when a prior WeChat opt-in exists',async()=>{
    const db=app.get(PrismaService), store=app.get(DataStore);
    const {user}=await family();
    const parentId=user.user.id;
    await db.wechatConsent.create({data:{parentId,version:gate,acceptedAt:new Date()}});
    const saved=await store.saveReminderChoice(parentId,{enabled:true,accepted:true});
    const claim=()=>store.claimReminder(parentId,'2026-12-29',null,saved.version);
    await db.familyCredential.update({where:{parentId},data:{consentedAt:null}});
    expect(await claim()).toBeUndefined();
    await db.familyCredential.delete({where:{parentId}});
    await db.wechatConsent.update({where:{parentId},data:{version:'previous'}});
    expect(await claim()).toBeUndefined();
    await db.wechatConsent.update({where:{parentId},data:{version:gate}});
    expect(await claim()).toEqual(expect.any(String));
  });

  it('suspends only the affected child’s already-open room while a deletion is pending',async()=>{
    const {user,api,child,post}=await family();
    const second=reply.child(await post('children').send({nickname:'同机乙',grade:2}).expect(201));
    const bind=async(id:string)=>(await api.get('/api/children').auth(user.token,{type:'bearer'})
      .set('X-Learning-Child',id).set('X-Room-Binding','1').expect(200)).headers['x-room-binding'] as string;
    const check=(proof:string)=>api.post('/api/auth/room-status').set('Authorization','RoomCheck '+proof).send({});
    const firstRoom=await bind(child.id),secondRoom=await bind(second.id);
    const previousRelease=app.get(AuthService).roomCheckProof(firstRoom.split('.')[0]);
    expect(firstRoom).not.toEqual(secondRoom);
    await check(previousRelease).expect(201,{active:true});
    await check(firstRoom).expect(201,{active:true});
    await check(secondRoom).expect(201,{active:true});
    const db=app.get(PrismaService);
    const where={parentId:user.user.id};
    await db.familyCredential.update({where,data:{erasureScope:'child:'+child.id}});
    await check(firstRoom).expect(401);
    await check(previousRelease).expect(401);
    await check(secondRoom).expect(201,{active:true});
    await api.get('/api/children').auth(user.token,{type:'bearer'}).set('X-Learning-Child',child.id)
      .set('X-Room-Binding','1').expect(403);
    await db.familyCredential.update({where,data:{erasureScope:'family'}});
    await check(secondRoom).expect(401);
  });

  it('keeps a pending child out of reminders and pauses plan edits without trapping the sibling',async()=>{
    const {user,login,post,child}=await family();
    const store=app.get(DataStore),db=app.get(PrismaService),parentId=user.user.id;
    const grant=reply.grant(await post('auth/guardian/unlock').send(login).expect(201)).grant;
    const edit=(path:string)=>post(path).set('X-Guardian-Grant',grant);
    const saved=await store.saveReminderChoice(parentId,{enabled:true,accepted:true});
    const claim=()=>store.claimReminder(parentId,'2026-12-29',null,saved.version);
    await db.familyCredential.update({where:{parentId},data:{erasureScope:'child:'+child.id}});
    expect(await store.countUnstudiedChildren(parentId,'2026-12-29')).toBe(0);
    expect(await claim()).toBeUndefined();
    await edit('children/'+child.id+'/daily-goal').send({newWordsPerDay:12}).expect(409);
    await edit('children/'+child.id+'/textbook').send({textbookId:'pep-g3b-v1'}).expect(409);
    await edit('children/'+child.id+'/textbook').send({textbookId:'pep-g4a-v1',promoteFromGrade:3,expectedTextbookId:child.textbookId}).expect(409);
    expect(await store.findChild(child.id)).toMatchObject({grade:3,textbookId:child.textbookId,newWordsPerDay:10});
    const sibling=reply.child(await post('children').send({nickname:'同户乙',grade:2}).expect(201));
    expect(await store.countUnstudiedChildren(parentId,'2026-12-29')).toBe(1);
    await edit('children/'+sibling.id+'/daily-goal').send({newWordsPerDay:12}).expect(201);
    expect(await claim()).toEqual(expect.any(String));
    // The parent still needs to select the original child in order to finish deletion.
    await edit('children/'+child.id+'/current').send({}).expect(201);
  });

  it('does not expand a pending family erasure to include a newly created profile',async()=>{
    const {child,login,post,api,user}=await family();
    const db=app.get(PrismaService);
    const binding=await api.get('/api/children').auth(user.token,{type:'bearer'}).set('X-Room-Binding','1').expect(200);
    const store=app.get(DataStore);
    const choice=await store.saveReminderChoice(user.user.id,{enabled:true,accepted:true,acceptedAt:new Date()});
    const grant=reply.grant(await post('auth/guardian/unlock').send(login).expect(201)).grant;
    const second=reply.child(await post('children').send({nickname:'同户乙',grade:2}).expect(201));
    const parentId=(await db.child.findUniqueOrThrow({where:{id:child.id}})).parentId;
    const first=[child.id,second.id].sort()[0];
    const old=process.env.PRIVACY_ROOM_ORIGIN;
    const mock=jest.spyOn(globalThis,'fetch').mockImplementationOnce(roomReply(first)).mockRejectedValue(new Error('offline'));
    const erase=()=>post('auth/guardian/erase').send({...login,scope:'family',confirmation:'注销家庭账号'});
    try {
      process.env.PRIVACY_ROOM_ORIGIN='https://room.example.test';
      await erase().expect(503);
      await api.post('/api/auth/room-status').set('Authorization','RoomCheck '+binding.headers['x-room-binding']).send({}).expect(401);
      expect(await store.getReminder(parentId)).toMatchObject({enabled:false,accepted:false,acceptedAt:null});
      expect(await store.claimReminder(parentId,'2026-12-29',null,choice.version)).toBeUndefined();
      await post('reminders/accept').set('X-Guardian-Grant',grant).send({}).expect(409);
      await post('reminders/enabled').set('X-Guardian-Grant',grant).send({enabled:true}).expect(409);
      await post('reminders/enabled').set('X-Guardian-Grant',grant).send({enabled:false}).expect(201);
      await post('auth/guardian/room').set('X-Learning-Child',child.id).send({...login,childId:child.id,sharingEnabled:true}).expect(409);
      await post('children').send({nickname:'待删除期间',grade:1}).expect(409);
      await post('study/practice').send({focus:'today',mode:'normal'}).expect(403);
      await db.child.create({data:{id:randomUUID(),parentId,nickname:'旧服务新增',grade:1}});
      await erase().expect(409);
      expect(await db.child.count({where:{parentId}})).toBe(3);
      expect(mock).toHaveBeenCalledTimes(2);
    }finally{
      mock.mockRestore();
      if(old===undefined)delete process.env.PRIVACY_ROOM_ORIGIN;else process.env.PRIVACY_ROOM_ORIGIN=old;
    }
  });
  it('acknowledges deletion retries without allowing delayed creation to resurrect the same identity',async()=>{
    const {login,post}=await family();
    const input={nickname:'单次建档',grade:1,requestId:randomUUID()};
    const target=reply.child(await post('children').send(input).expect(201));
    const old=process.env.PRIVACY_ROOM_ORIGIN;
    const mock=jest.spyOn(globalThis,'fetch').mockImplementation(roomReply(target.id));
    const erase=()=>post('auth/guardian/erase').set('X-Learning-Child',target.id).send({...login,scope:'child',childId:target.id,confirmation:'删除孩子档案'});
    try{
      process.env.PRIVACY_ROOM_ORIGIN='https://room.example.test';
      await erase().expect(201);
      await erase().expect(201).expect(r=>expect(r.body).toMatchObject({erased:true,replayed:true}));
      expect(mock).toHaveBeenCalledTimes(1);
      await post('children').send(input).expect(409);
      expect(reply.child(await post('children').send({...input,requestId:randomUUID()}).expect(201)).id).not.toBe(target.id);
    }finally{
      mock.mockRestore();
      if(old===undefined)delete process.env.PRIVACY_ROOM_ORIGIN;else process.env.PRIVACY_ROOM_ORIGIN=old;
    }
  });

});
