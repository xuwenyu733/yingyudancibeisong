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

  it('does not expand a pending family erasure to include a newly created profile',async()=>{
    const {child,login,post}=await family();
    const db=app.get(PrismaService);
    const second=reply.child(await post('children').send({nickname:'同户乙',grade:2}).expect(201));
    const parentId=(await db.child.findUniqueOrThrow({where:{id:child.id}})).parentId;
    const first=[child.id,second.id].sort()[0];
    const old=process.env.PRIVACY_ROOM_ORIGIN;
    const mock=jest.spyOn(globalThis,'fetch').mockImplementationOnce(roomReply(first)).mockRejectedValue(new Error('offline'));
    const erase=()=>post('auth/guardian/erase').send({...login,scope:'family',confirmation:'注销家庭账号'});
    try {
      process.env.PRIVACY_ROOM_ORIGIN='https://room.example.test';
      await erase().expect(503);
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
