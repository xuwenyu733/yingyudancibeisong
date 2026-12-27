import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaService } from '../src/prisma/prisma.service';
import { DataStore } from '../src/store/data.store';
import { ReportsService } from '../src/reports/reports.service';
import { StudyService } from '../src/study/study.service';
import { StudyQueries } from '../src/study/study-queries';
import { WalletService } from '../src/economy/wallet.service';
import { pepBooks, pepUnits, pepWords } from '../src/data/pep-catalog';
import { DAY_MS } from '../src/study/learning-evidence';
import { recentUnitTest } from '../src/study/unit-exposure';
import { judgeZhToEn } from '../src/study/answer-judge';
import { type SkillFocus } from '../src/study/skill-training';

describe('child learning evidence across an isolated SQLite store', () => {
  const base = join(__dirname,'..');
  const root = mkdtempSync(join(tmpdir(),'word-quest-evidence-'));
  const file = join(root,'samples.db');
  const url = 'file:' + file.replaceAll('\\','/');
  const db = new PrismaService({datasources:{db:{url}}});
  const store = new DataStore(db);
  const study = new StudyService(store,new WalletService(db),db,new StudyQueries(db));
  const reports = new ReportsService(store,db);
  const unit = pepUnits[0], book = pepBooks[0];
  const words = pepWords.filter(w=>w.unitId===unit.id);
  beforeAll(async()=>{
    writeFileSync(file,'',{flag:'wx'});
    execFileSync(process.execPath,[join(base,'node_modules/prisma/build/index.js'),'migrate','deploy'],{
      cwd:base,env:{ ...process.env,DATABASE_URL:url },
    });
    await db.textbook.create({data:book});
    await db.unit.create({data:unit});
    await db.word.createMany({data:words});
  }, 30000);
  afterAll(async()=>{
    await db.$disconnect();
    for(const key of ['samples.db','samples.db-journal','samples.db-wal','samples.db-shm']) rmSync(join(root,key),{force:true});
    rmdirSync(root);
  });
  async function learner(days:number) {
    const id = randomUUID();
    const parent = await db.parent.create({data:{
      id,openid:id,nickname:'测试家庭',currentChildId:id,
      children:{create:{id,grade:book.grade,nickname:'测试档案',textbookId:book.id}},
    }});
    const past = new Date(Date.now() - (days+0.2)*DAY_MS);
    await db.reviewState.createMany({data:words.map(w=>({
      childId:id,wordId:w.id,createdAt:past,lastStudiedAt:past,nextReviewAt:new Date(Date.now()+DAY_MS),
    }))});
    return parent;
  }
  it.each([7,30])('excludes a just-completed unit test from a day %i unprompted sample', async days=>{
    for (const mode of ['unit','control','regular']) {
      const parent = await learner(days);
      if(mode!=='control') {
        const first = await study.start(parent,mode==='unit'?{unitId:unit.id,focus:'unitTest'}:
          {unitId:unit.id,focus:'learned',mode:'review'});
        await study.submit(parent,{sessionId:first.sessionId,answers:first.words.map(w=>({wordId:w.id,answer:'—'}))});
      }
      const next = await study.start(parent,{focus:days===7?'recall':'recall30',mode:'review'});
      expect(next.words).toHaveLength(3);
      await study.submit(parent,{sessionId:next.sessionId,answers:next.words.map(w=>({
        wordId:w.id,answer:words.find(v=>v.id===w.id)!.spelling,
      }))});
      const report=await reports.weekly(parent);
      const clean=mode==='control'?3:0;
      expect(report.recallWindows.find(r=>r.days===days)).toMatchObject({
        independentCorrect:3,tested:3,cleanSample:clean,cleanCorrect:clean,recentExposure:3-clean,
      });
      expect(report.recallPace?.tested).toBe(clean);
      if(mode==='unit'){
        expect(report.studiedCount).toBe(0);
        expect(await db.walletLedger.count({where:{childId:parent.currentChildId!}})).toBe(0);
        // Legacy measurements are filtered on read even if an older client
        // did not mark exposure on the original attempt.
        await db.studyAttempt.updateMany({where:{childId:parent.currentChildId!},data:{recentExposure:false,exposureGapSeconds:DAY_MS/1000+1}});
        const reread = await reports.weekly(parent);
        expect(reread.recallPace?.tested).toBe(0);
        expect(reread.recallWindows.find(r=>r.days===days)?.cleanSample).toBe(0);
      }
    }
  });
  it('checks the exclusive 24-hour boundary and never counts a later exam',()=>{
    const now = new Date();
    const at = (offset:number)=>recentUnitTest({start:+now+offset,end:+now+offset},now);
    expect(at(-DAY_MS)).toBeUndefined();
    expect(at(1)).toBeUndefined();
    expect(at(-DAY_MS+1)).toBeDefined();
  });
  it('serves five specific skill drills and keeps a silent reading out of listening scores',async()=>{
    const parent=await learner(3);
    const initial=await reports.weekly(parent);
    expect(initial.upcoming?.days).toHaveLength(7);
    expect(initial.upcoming?.days[0].count).toBe(3);
    for (const [focus,exercise] of Object.entries({
      listenSkill:'listen', readSkill:'read', buildSkill:'tiles', writeSkill:'write', useSkill:'context',
    })){
      const group = await study.start(parent,{mode:'review',focus:focus as SkillFocus});
      expect(group.words.map(w=>w.exercise)).toEqual([exercise,exercise,exercise]);
      const answers=group.words.map((w,index)=>({
        wordId:w.id, answer:['listen','read'].includes(exercise)?w.meaning:w.spelling,
        ...(index===0&&exercise==='listen'?{readingFallback:true}:{}),
        ...(index===0&&exercise==='write'?{assisted:true}:{}),
      }));
      const submit={sessionId:group.sessionId,answers};
      expect(await study.submit(parent,submit)).toMatchObject({correct:3,independentCorrect:['context','write'].includes(exercise)?(exercise==='write'?2:3):0});
      await study.submit(parent,submit);
    }
    const report=await reports.weekly(parent);
    expect(report.training?.map(v=>v.attempted)).toEqual([2,3,3,3,3]);
    expect(report.training?.find(v=>v.focus==='writeSkill')).toMatchObject({correct:3,supported:1});
    expect(report.studiedCount).toBe(15);
    expect((await reports.weekly(await learner(2))).training?.every(v=>v.attempted===0)).toBe(true);
  });
  it.each([['who','WHO'],['US','us'],['it','IT'],['polish','Polish'],['may','May'],['china','China'],['i','I']])(
    'distinguishes %s from %s in writing but accepts the matching lower-case tiles',(answer,word)=>{
      expect(judgeZhToEn(answer,word)).toBe(false);
      expect(judgeZhToEn(word,word)).toBe(true);
      expect(judgeZhToEn(word.toLowerCase(),word,[],'',false,false)).toBe(true);
    });
});
