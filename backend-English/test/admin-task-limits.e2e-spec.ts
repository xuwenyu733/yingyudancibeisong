import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AdminService } from '../src/admin/admin.service';
import { AdminAuthService } from '../src/admin/admin-auth.service';
import type { UpsertTaskDto } from '../src/admin/dto/admin.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { DataStore } from '../src/store/data.store';
import { WalletService } from '../src/economy/wallet.service';

describe('admin daily task limits in an isolated store', () => {
  const base = join(__dirname,'..');
  const root = mkdtempSync(join(tmpdir(),'wq-task-settings-'));
  const file = join(root,'tasks.db');
  const url = 'file:' + file.replaceAll('\\','/');
  const db = new PrismaService({datasources:{db:{url}}});
  const store = new DataStore(db);
  let admin: AdminService;
  const oldSecret = process.env.AUTH_SECRET;
  beforeAll(()=>{
    writeFileSync(file,'',{flag:'wx'});
    execFileSync(process.execPath,[join(base,'node_modules/prisma/build/index.js'),'migrate','deploy'],{
      cwd:base,env:{...process.env,DATABASE_URL:url},
    });
    process.env.AUTH_SECRET=randomUUID();
    admin=new AdminService(db,store,new WalletService(db),new AdminAuthService(db));
  },30000);
  afterAll(async()=>{
    if(oldSecret===undefined)delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET=oldSecret;
    await db.$disconnect();
    for(const suffix of ['','-journal','-wal','-shm'])rmSync(file+suffix,{force:true});
    rmdirSync(root);
  });

  it.each([['attempts',70],['correct',70],['review_correct',40]] as const)(
    'allows the last reachable %s task, saves larger inactive drafts and protects old claims',async(metric,maximum)=>{
      const id=randomUUID();
      const draft: UpsertTaskDto={id,key:id,title:'目标',desc:'说明',metric,target:maximum+1,reward:10,sort:1,mode:'create'};
      const active=()=>db.dailyTaskDef.findUniqueOrThrow({where:{id}});
      const version=async()=> (await admin.listTasks()).find(t=>t.id===id)!.expectedVersion;
      await expect(admin.upsertTask(draft)).rejects.toThrow('最多计入');
      await expect(admin.upsertTask({...draft,active:true})).rejects.toThrow('最多计入');
      expect(await db.dailyTaskDef.count({where:{id}})).toBe(0);
      await admin.upsertTask({...draft,active:false});
      const edit: UpsertTaskDto={...draft,mode:'edit'};
      await admin.upsertTask({...edit,title:'停用时仍可改名',expectedVersion:await version()});
      expect((await active()).active).toBe(false);
      await expect(admin.upsertTask({...edit,active:true,expectedVersion:await version()})).rejects.toThrow('最多计入');
      await admin.upsertTask({...edit,active:true,target:maximum,expectedVersion:await version()});
      await expect(admin.upsertTask({...edit,expectedVersion:await version()})).rejects.toThrow('最多计入');
      expect(await active()).toMatchObject({active:true,target:maximum});
      // Simulate a legacy definition and the reward snapshot that already belongs to a child.
      const original=await db.dailyTaskDef.update({where:{id},data:{target:maximum+1}});
      await db.parent.create({data:{id,openid:id,nickname:'测试家长',children:{create:{id,nickname:'练习',grade:2}}}});
      const claim=await db.dailyTaskClaim.create({data:{childId:id,taskId:id,day:'2026-12-29',reward:original.reward,snapshot:JSON.stringify({def:original})}});
      await admin.upsertTask({...edit,active:false,reward:25,expectedVersion:await version()});
      expect(await active()).toMatchObject({active:false,target:maximum+1});
      expect(await db.dailyTaskClaim.findFirst({where:{taskId:id}})).toEqual(claim);
    });
});
