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
import { AdminService } from '../src/admin/admin.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Guardian privacy (e2e)', () => {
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

  it('accepts one authenticated order review and tracks its status without deleting orders',async()=>{
    const {post,login,api,user}=await family();
    const db=app.get(PrismaService);
    const {parentId}=await db.familyCredential.findUniqueOrThrow({where:{username:login.username}});
    const id=randomUUID();
    await db.order.create({data:{id,parentId,planId:'qa',amount:1,status:'paid',channel:'test',outTradeNo:id}});
    await post('auth/guardian/review').expect(403);
    const {grant}=reply.grant(await post('auth/guardian/unlock').send(login).expect(201));
    const submit=()=>post('auth/guardian/review').set('X-Guardian-Grant',grant).expect(201);
    const ticket=reply.ticket(await submit()).ticket;
    expect(ticket).toMatch(/^[0-9a-f]{32}$/);
    expect(reply.ticket(await submit()).ticket).toBe(ticket);
    const admin=app.get(AdminService);
    expect((await admin.privacyTickets()).some(x=>x.reviewTicket===ticket)).toBe(true);
    await admin.acknowledgePrivacy(ticket);
    const state=await api.get('/api/auth/guardian/privacy').auth(user.token,{type:'bearer'}).expect(200);
    expect(state.body).toMatchObject({ticket,seen:true,hasOrders:true});
    expect(await db.order.count({where:{id}})).toBe(1);
  });

  it('records opt-in instead of inferring it from signup, and asks an old family to confirm once',async()=>{
    const api=request(app.getHttpServer()), db=app.get(PrismaService), data=credentials();
    await api.post('/api/auth/family/register').send(data).expect(403);
    await api.post('/api/auth/family/register').send({...data,guardianConsent:'other'}).expect(400);
    expect(await db.familyCredential.count({where:{username:data.username}})).toBe(0);
    const f=await family();
    await f.api.get('/api/auth/guardian/privacy').auth(f.user.token,{type:'bearer'}).expect(200)
      .expect(r=>expect(r.text).toContain('children-v1'));
    await db.familyCredential.update({where:{username:f.login.username},data:{consentedAt:null,consentVersion:null}});
    await api.post('/api/auth/family/login').send(f.login).expect(403);
    await api.post('/api/auth/family/login').send({...f.login,guardianConsent:gate}).expect(201);
    await api.post('/api/auth/family/login').send(f.login).expect(201);
  });

  it('preserves recovery codes while awaiting the current notice for an existing household',async()=>{
    const {login,api,post,user}=await family();
    const db=app.get(PrismaService);
    const issued=reply.recovery(await post('auth/family/recovery-code').send(login).expect(201));
    await db.familyCredential.update({where:{parentId:user.user.id},data:{consentVersion:null,consentedAt:null}});
    const reset={username:login.username,password:randomUUID(),recoveryCode:issued.recoveryCode};
    await api.post('/api/auth/family/reset').send(reset).expect(403);
    const ok=reply.family(await api.post('/api/auth/family/reset').send({...reset,guardianConsent:gate}).expect(201));
    await api.get('/api/children').auth(ok.token,{type:'bearer'}).expect(200);
    await api.post('/api/auth/family/reset').send({...reset,guardianConsent:gate}).expect(401);
  });

  it('rejects changes outside the current five-minute guardian approval and never authorizes a second device',async()=>{
    const {api,login,child,post}=await family();
    const other=reply.family(await api.post('/api/auth/family/login').send(login).expect(201));
    const change='children/'+child.id+'/daily-goal';
    await post(change).send({newWordsPerDay:12}).expect(403);
    await post('children/'+child.id+'/textbook').send({textbookId:child.textbookId}).expect(403);
    await post('children/'+child.id+'/current').send({}).expect(403);
    await post('reminders/enabled').send({enabled:true}).expect(403);
    await post('auth/guardian/unlock').send(credentials()).expect(403);
    const unlock=async()=>reply.grant(await post('auth/guardian/unlock').send(login).expect(201)).grant;
    const grant=await unlock();
    await post(change,other.token).set('X-Guardian-Grant',grant).send({newWordsPerDay:12}).expect(403);
    await post(change).set('X-Guardian-Grant',grant).send({newWordsPerDay:12}).expect(201);
    await post('auth/guardian/lock').expect(201);
    await post(change).set('X-Guardian-Grant',grant).send({newWordsPerDay:16}).expect(403);
    const next=await unlock();
    const clock=jest.spyOn(Date,'now').mockReturnValue(Date.now()+301000);
    try{await post(change).set('X-Guardian-Grant',next).send({newWordsPerDay:17}).expect(403);}
    finally{clock.mockRestore();}
    expect((await app.get(PrismaService).child.findUniqueOrThrow({where:{id:child.id}})).newWordsPerDay).toBe(12);
  });

  it('resumes family cleanup after the last confirmed room without restarting at the first child',async()=>{
    const {post,login,child}=await family();
    const second=reply.child(await post('children').send({nickname:'弟弟',grade:2}).expect(201));
    const [firstId,lastId]=[child.id,second.id].sort();
    const prev=process.env.PRIVACY_ROOM_ORIGIN;
    process.env.PRIVACY_ROOM_ORIGIN='https://room.example.test';
    const send=()=>post('auth/guardian/erase').send({...login,scope:'family',confirmation:'注销家庭账号'});
    const mock=jest.spyOn(globalThis,'fetch').mockImplementationOnce(roomReply(firstId)).mockRejectedValueOnce(Error('offline')).mockImplementationOnce(roomReply(lastId)).mockRejectedValue(Error('unexpected extra call'));
    try {
      await send().expect(503);
      await send().expect(201);
      expect(mock).toHaveBeenCalledTimes(3);
    } finally {
      mock.mockRestore();
      if(prev===undefined)delete process.env.PRIVACY_ROOM_ORIGIN;
      else process.env.PRIVACY_ROOM_ORIGIN=prev;
    }
  });

  it('sends a scoped room approval, not credentials, and rejects stale or changed instructions', async () => {
    const {child,login,post,api,user}=await family();
    const old=process.env.PRIVACY_ROOM_ORIGIN;
    process.env.PRIVACY_ROOM_ORIGIN='https://room.example.test';
    const original={childId:child.id,sharingEnabled:false};
    const change=()=>post('auth/guardian/room').send({...login,...original});
    const deny=jest.spyOn(globalThis,'fetch').mockRejectedValue(Error('unexpected network'));
    try {
      for(const mode of ['changed','expired','valid']) {
        let confirmed=false;
        deny.mockImplementationOnce(async (_url,init)=>{
          const auth=new Headers(init?.headers).get('Authorization') || '';
          expect(auth.startsWith('RoomGuardian ')).toBe(true);
          expect(JSON.stringify(init)).not.toContain(login.password);
          expect(JSON.stringify(init)).not.toContain(user.token);
          expect(JSON.parse(init?.body as string)).toEqual(original);
          const clock=mode==='expired'?jest.spyOn(Date,'now').mockReturnValue(Date.now()+11_000):undefined;
          try {
            await api.post('/api/auth/room-approval').set('Authorization',auth)
              .send(mode==='changed'?{...original,sharingEnabled:true}:original).expect(mode==='valid'?201:403);
          } finally {clock?.mockRestore();}
          await api.post('/api/auth/room-approval').set('Authorization',auth).send(original).expect(403);
          confirmed=true;
          return Response.json({ok:true,enabled:false,sharingEnabled:false});
        });
        await change().expect(mode==='valid'?201:503);
        expect(confirmed).toBe(true);
      }
    }finally{
      deny.mockRestore();
      if(old===undefined)delete process.env.PRIVACY_ROOM_ORIGIN;
      else process.env.PRIVACY_ROOM_ORIGIN=old;
    }
  });

  it('does not remove learning data until a trusted room confirms the same child; replays and family erasure are scoped',async()=>{
    const {child,login,post,user,api}=await family();
    const sibling=reply.child(await post('children').send({nickname:'小林',grade:4}).expect(201));
    const other=await family();
    const db=app.get(PrismaService);
    const requestErase=()=>post('auth/guardian/erase').set('X-Learning-Child',child.id);
    const data={...login,scope:'child',childId:child.id,confirmation:'删除孩子档案'};
    const old=process.env.PRIVACY_ROOM_ORIGIN;
    const mock=jest.spyOn(globalThis,'fetch').mockRejectedValue(new Error('no real network'));
    try{
      process.env.PRIVACY_ROOM_ORIGIN='http://untrusted.invalid';
      await requestErase().send(data).expect(503);
      process.env.PRIVACY_ROOM_ORIGIN='https://room.example.test';
      await requestErase().send({...data,childId:other.child.id}).expect(400);
      await requestErase().send({...data,confirmation:''}).expect(400);
      await requestErase().send({...data,password:randomUUID()}).expect(403);
      expect(mock).not.toHaveBeenCalled();
      await requestErase().send(data).expect(503);
      mock.mockResolvedValueOnce(Response.json({ok:true,childId:sibling.id,roomErased:true}));
      await requestErase().send(data).expect(503);
      expect(await db.child.count({where:{parentId:user.user.id}})).toBe(2);
      await api.get('/api/children').auth(user.token,{type:'bearer'}).set('X-Room-Binding','1').set('X-Learning-Child',child.id).expect(403);
      mock.mockImplementationOnce(roomReply(child.id));
      await requestErase().send(data).expect(201);
      expect(await db.child.count({where:{id:child.id}})).toBe(0);
      expect(await db.child.count({where:{id:sibling.id}})).toBe(1);
      mock.mockImplementationOnce(roomReply(sibling.id));
      await post('auth/guardian/erase').send({...login,scope:'family',confirmation:'注销家庭账号'}).expect(201);
      await api.get('/api/children').auth(user.token,{type:'bearer'}).expect(401);
      expect(await db.familyCredential.count({where:{username:login.username}})).toBe(0);
      expect(await db.child.count({where:{id:other.child.id}})).toBe(1);
    }finally{
      mock.mockRestore();
      if(old===undefined)delete process.env.PRIVACY_ROOM_ORIGIN;
      else process.env.PRIVACY_ROOM_ORIGIN=old;
    }
  });
});
