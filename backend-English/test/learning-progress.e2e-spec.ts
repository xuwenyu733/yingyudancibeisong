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
import { MissionService } from '../src/economy/mission.service';
import { EconomyService } from '../src/economy/economy.service';
import { ShopService } from '../src/economy/shop.service';
import { ContinuityService } from '../src/study/continuity.service';
import { WalletService } from '../src/economy/wallet.service';
import { pepBooks, pepUnits, pepWords } from '../src/data/pep-catalog';
import { DAY_MS } from '../src/study/learning-evidence';
import { recentUnitTest } from '../src/study/unit-exposure';
import { judgeZhToEn } from '../src/study/answer-judge';
import { applyRating } from '../src/study/srs';
import { forgettingRisk, loadRecallProbes } from '../src/study/forgetting-risk';
import { makeContextPrompt } from '../src/study/learning-evidence';
import { toPublicWord } from '../src/common/word';
import * as calendar from '../src/common/day';
import { transferPrompt } from '../src/study/transfer-prompt';
import { type SkillFocus, editorialPrompt } from '../src/study/skill-training';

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
  async function learner(days:number,known=words.length) {
    const id = randomUUID();
    const parent = await db.parent.create({data:{
      id,openid:id,nickname:'测试家庭',currentChildId:id,
      children:{create:{id,grade:book.grade,nickname:'测试档案',textbookId:book.id}},
    }});
    const past = new Date(Date.now() - (days+0.2)*DAY_MS);
    await db.reviewState.createMany({data:words.slice(0,known).map(w=>({
      childId:id,wordId:w.id,createdAt:past,lastStudiedAt:past,nextReviewAt:new Date(Date.now()+DAY_MS),
    }))});
    return parent;
  }
  it('does not rewrite the thirty-day prior-test subgroup when a late seven-day probe arrives afterwards',async()=>{
    const p=await learner(7.5);
    const early=await study.start(p,{mode:'review',focus:'recall'});
    const answer=(sessionId:string)=>({sessionId,answers:early.words.map(q=>({
      wordId:q.id,answer:words.find(w=>w.id===q.id)!.spelling,
    }))});
    const at=new Date(Date.now()-30.5*DAY_MS);
    await db.reviewState.updateMany({where:{childId:p.id},data:{createdAt:at,lastStudiedAt:at}});
    await db.practiceSession.update({where:{id:early.sessionId},data:{createdAt:new Date(+at+7*DAY_MS)}});
    const later=await study.start(p,{mode:'review',focus:'recall30'});
    await study.submit(p,answer(later.sessionId));
    const before=await reports.weekly(p);
    expect(before.recallWindows[1]).toMatchObject({tested:3,cleanSample:3,withoutEarlierTest:3,withoutEarlierCorrect:3});
    const late=await study.submit(p,answer(early.sessionId));
    expect(late).toMatchObject({outsideWindow:3,earnedPoints:0});
    expect(await study.submit(p,answer(early.sessionId))).toEqual(late);
    expect((await reports.weekly(p)).recallWindows[1]).toEqual(before.recallWindows[1]);
    // A documented earlier sitting still excludes the affected word.
    await db.reviewState.updateMany({where:{childId:p.id,wordId:words[0].id},
      data:{recallAssessedAt:new Date(+at+7*DAY_MS)}});
    expect((await reports.weekly(p)).recallWindows[1]).toMatchObject({tested:3,cleanSample:3,withoutEarlierTest:2,withoutEarlierCorrect:2});
  });

  it.each([7,30])('keeps the original %i-day score but never uses a superseded meaning to adapt a word',async days=>{
    const p=await learner(days);
    const packet=await study.start(p,{mode:'review',focus:days===7?'recall':'recall30'});
    await study.submit(p,{sessionId:packet.sessionId,answers:packet.words.map(w=>({wordId:w.id,answer:'—'}))});
    const probeIds=async()=>[...(await loadRecallProbes(db,p.id,words.map(w=>w.id),new Date())).keys()].sort();
    const report=await reports.weekly(p);
    expect(report.recallPace).toMatchObject({tested:3,correct:0});
    expect(await probeIds()).toHaveLength(3);
    const change=(meaning:string)=>db.word.update({where:{id:words[0].id},data:{meaning}});
    try{
      await change('修订过的词义');
      const current=await reports.weekly(p);
      expect(current.recallWindows).toEqual(report.recallWindows);
      expect(current.recallPace).toMatchObject({tested:2,correct:0});
      expect(await probeIds()).toEqual(words.slice(1).map(w=>w.id).sort());
      expect(current.missedAssessment?.map(w=>w.id)).not.toContain(words[0].id);
    }finally{await change(words[0].meaning)}
    expect((await reports.weekly(p)).recallPace).toMatchObject({tested:3,correct:0});
  });

  it('observes unsubmitted study exposure but never grants study points before completion',async()=>{
    const p=await learner(7.5);
    await study.start(p,{mode:'review',focus:'readSkill'});
    const test=await study.start(p,{mode:'review',focus:'recall'});
    const twin=await study.start(p,{mode:'review',focus:'recall'});
    expect(test.sessionId).toBe(twin.sessionId);
    await study.submit(p,{sessionId:test.sessionId,answers:test.words.map(w=>({wordId:w.id,answer:'—'}))});
    const report=await reports.weekly(p);
    expect(report).toMatchObject({studiedCount:0,activeDays:0,assessmentOnlyDays:1,wrongWordCount:0,wrongTop:[]});
    expect(report.recallWindows[0]).toMatchObject({tested:3,recentExposure:3,cleanSample:0});
    expect(report.familyPractice).toHaveLength(3);
    expect(report.practiceSuggestion).toContain('小测');
    expect(await db.walletLedger.count({where:{childId:p.id}})).toBe(0);
  });

  it('keeps the review stage on successful guided tiles and prefers a later hint in family practice',async()=>{
    const p=await learner(4);
    await db.reviewState.updateMany({where:{childId:p.id},data:{box:6,intervalDays:30,nextReviewAt:new Date(Date.now()-1000)}});
    const answer=async (focus:SkillFocus,assisted=false)=>{
      const sheet=await study.start(p,{mode:'review',focus});
      return study.submit(p,{sessionId:sheet.sessionId,answers:sheet.words.map(w=>({wordId:w.id,answer:w.spelling,assisted}))});
    };
    await answer('buildSkill');
    expect(await db.reviewState.count({where:{childId:p.id,box:6,lapses:0,intervalDays:3}})).toBe(3);
    for(const points of [15,6,0])expect(await answer('writeSkill')).toMatchObject({earnedPoints:points});
    await new Promise(resolve=>setTimeout(resolve,3));
    await answer('writeSkill',true);
    expect((await reports.weekly(p)).familyPractice?.length).toBe(3);
  });

  it('honours one task receipt across edits and never reapplies the free outfit on a purchase replay',async()=>{
    const p=await learner(3),wallet=new WalletService(db);
    const gifts=new MissionService(db,wallet),shop=new ShopService(db,wallet);
    const task=randomUUID();
    await db.dailyTaskDef.create({data:{id:task,key:task,title:'原任务',desc:'模拟',metric:'review_correct',target:3,reward:25,sort:1}});
    const answerOne=async()=>{
      const pack=await study.start(p,{mode:'review',focus:'rewrite',wordIds:[words[0].id]});
      await study.submit(p,{sessionId:pack.sessionId,answers:[{wordId:words[0].id,answer:words[0].spelling}]});
    };
    for(let i=0;i<3;i++)await answerOne();
    expect((await gifts.status(p.id)).tasks[0]).toMatchObject({progress:1,complete:false});
    const more=await study.start(p,{mode:'review',focus:'writeSkill'});
    await study.submit(p,{sessionId:more.sessionId,answers:more.words.map(w=>({wordId:w.id,answer:w.spelling}))});
    expect((await gifts.claimTask(p.id,task)).reward).toBe(25);
    await db.dailyTaskDef.update({where:{id:task},data:{target:8,reward:80,title:'变更'}});
    expect((await gifts.status(p.id)).tasks[0]).toMatchObject({target:3,reward:25,claimed:true,complete:true,title:'原任务'});
    await db.shopItem.createMany({data:['outfit-default','outfit-mint'].map((id,i)=>({id,name:id,category:'outfit',price:i*5,desc:'',roomAction:'{}'}))});
    await shop.buy(p.id,'outfit-default',0);await shop.buy(p.id,'outfit-mint',5);await shop.buy(p.id,'outfit-default',0);
    expect((await shop.listInventory(p.id)).items.filter(r=>r.equipped).map(r=>r.id)).toEqual(['outfit-mint']);
    const oldOutfit='legacy-'+randomUUID();
    await db.shopItem.create({data:{id:oldOutfit,name:'历史样式',category:'outfit',price:0,desc:'',roomAction:'{}'}});
    await db.inventoryItem.create({data:{childId:p.id,itemId:oldOutfit}});
    const initial=await shop.roomStyle(p.id);
    await expect(shop.equip(p.id,oldOutfit)).rejects.toThrow('暂不能使用');
    expect(await shop.roomStyle(p.id)).toEqual(initial);
    expect((await shop.listInventory(p.id)).items.find(i=>i.id===oldOutfit)?.usable).toBe(false);
    await db.shopItem.update({where:{id:'outfit-mint'},data:{active:false}});
    expect(await shop.buy(p.id,'outfit-mint',5)).toMatchObject({alreadyOwned:true});
    const changes=await wallet.listLedger(p.id,2);
    const lower=await wallet.listLedger(p.id,2,changes[1].id);
    expect(new Set([...changes,...lower].map(r=>r.id)).size).toBe(4);
  });

  it('shows the latest wallet movement first even with identical timestamps and new entries between pages',async()=>{
    const p=await learner(3),wallet=new WalletService(db);
    const other=await learner(3),moment=new Date('2026-12-10T00:00:00.001Z');
    const insert=(childId:string,letter:string,amount:number)=>db.walletLedger.create({data:{
      id:letter+'-'+randomUUID(),eventId:randomUUID(),childId,delta:10,balanceAfter:amount,reason:'同步',createdAt:moment,
    }});
    await insert(p.id,'z',10);
    const foreign=await insert(other.id,'y',99);
    await insert(p.id,'b',20);
    await insert(p.id,'a',30);
    const first=await wallet.listLedger(p.id,2);
    expect(first.map(row=>row.balanceAfter)).toEqual([30,20]);
    const newest=await insert(p.id,'c',40);
    expect((await wallet.balanceAndLedger(p.id,first[1].id)).latestLedgerId).toBe(newest.id);
    const older=await wallet.listLedger(p.id,2,first[1].id);
    expect(older.map(row=>row.balanceAfter)).toEqual([10]);
    expect((await wallet.listLedger(p.id)).map(row=>row.balanceAfter)).toEqual([40,30,20,10]);
    await expect(wallet.listLedger(p.id,2,foreign.id)).rejects.toThrow('积分记录已变化');
    const fresh=await learner(3);
    expect(await wallet.balanceAndLedger(fresh.id)).toEqual({balance:0,rows:[]});
    await wallet.credit({childId:fresh.id,eventId:randomUUID(),amount:12,reason:'首次入账'});
    expect(await wallet.balanceAndLedger(fresh.id)).toMatchObject({balance:12,rows:[{balanceAfter:12,delta:12}]});
  });

  it('never carries completed reviews into tomorrow when a guardian lowers the daily limit',async()=>{
    const p=await learner(4,3),day=calendar.shanghaiDate();
    await db.studyAttempt.createMany({data:words.slice(0,3).map(word=>({
      id:randomUUID(),wordId:word.id,childId:p.id,day,review:true,correct:true,
    }))});
    await db.child.update({where:{id:p.id},data:{reviewLimitPerDay:1}});
    expect(await reports.weekly(p)).toMatchObject({upcoming:{carry:0,dailyLimit:1},reviewLoad:{reviewed:3,due:0}});
    await db.reviewState.update({where:{childId_wordId:{childId:p.id,wordId:words[0].id}},data:{nextReviewAt:new Date(0)}});
    expect(await reports.weekly(p)).toMatchObject({upcoming:{carry:1}});
    expect(await study.home(p)).toMatchObject({reviewedToday:3,reviewRemaining:0,reviewBacklog:1});
  });

  it('picks creditable review words and shows the actual remaining allowance for this child',async()=>{
    const p=await learner(4,4),wallet=new WalletService(db);
    const missions=new MissionService(db,wallet);
    const economy=new EconomyService(store,wallet,new ShopService(db,wallet),missions);
    const review=randomUUID(),both=randomUUID();
    await db.dailyTaskDef.createMany({data:[
      {id:review,key:review,metric:'review_correct',title:'复习三个词',desc:'模拟',target:3,reward:20,sort:200},
      {id:both,key:both,metric:'correct',title:'答对五道题',desc:'模拟',target:5,reward:25,sort:201},
    ]});
    await db.child.update({where:{id:p.id},data:{reviewLimitPerDay:2,newWordsPerDay:1}});
    const answer=async (id:string)=>{
      const pack=await study.start(p,{mode:'review',wordIds:[id]});
      const q=pack.words[0];
      const target=q.exercise==='read'||q.exercise==='listen' ? q.meaning :
        'contextAnswer' in q && typeof q.contextAnswer==='string' ? q.contextAnswer : q.spelling;
      const result=await study.submit(p,{sessionId:pack.sessionId,answers:[{wordId:id,answer:target}]});
      expect(result.correct).toBe(1);
    };
    const status=async()=> (await economy.missionStatus(p)).tasks;
    const credited=words[0].id;
    await answer(credited);
    const tasks=await status();
    const picked=tasks.find(t=>t.id===review);
    expect(picked).toMatchObject({progress:1,remainingCapacity:1});
    expect(tasks.find(t=>t.id===both)).toMatchObject({progress:1,remainingCapacity:2});
    const ids=picked?.suggestedReviewIds;
    expect(ids).toHaveLength(1);
    expect(ids).not.toContain(credited);
    expect(words.slice(1,4).map(w=>w.id)).toContain(ids?.[0]);
    await answer(ids![0]);
    expect((await status()).find(t=>t.id===review)).toMatchObject({progress:2,remainingCapacity:0,claimable:false});
    await db.child.update({where:{id:p.id},data:{reviewLimitPerDay:3}});
    const next=(await status()).find(t=>t.id===review)?.suggestedReviewIds;
    expect(next).toHaveLength(1);
    expect([credited,ids![0]]).not.toContain(next![0]);
    await answer(next![0]);
    const claimed=await economy.claimTask(p,review);
    expect(claimed.status?.tasks.find(t=>t.id===review)).toMatchObject({progress:3,claimed:true});
    expect((await economy.claimTask(p,review)).already).toBe(true);
  });

  async function beginnerMission() {
    const p=await learner(3,1),wallet=new WalletService(db);
    const service=new MissionService(db,wallet),task=randomUUID();
    await db.dailyTaskDef.create({data:{id:task,key:task,title:'复习答对三次',desc:'模拟',metric:'review_correct',target:3,reward:20,sort:100}});
    const status=async()=> (await service.status(p.id)).tasks.find(t=>t.id===task);
    const review=async (i=0)=>{
      const pack=await study.start(p,{mode:'review',focus:'rewrite',wordIds:[words[i].id]});
      const input={sessionId:pack.sessionId,answers:[{wordId:words[i].id,answer:words[i].spelling}]};
      await study.submit(p,input);
      await study.submit(p,input);
    };
    const learn=async (deferred=false)=>{
      const pack=await study.start(p,{mode:'normal',focus:'units',unitId:unit.id});
      expect(pack.words).toHaveLength(2);
      const finishedAt=Date.now()-DAY_MS;
      if(deferred)await db.practiceSession.update({where:{id:pack.sessionId},data:{createdAt:new Date(finishedAt-1000)}});
      const result=await study.submit(p,{sessionId:pack.sessionId,answers:pack.words.map(w=>({
        wordId:w.id,answer:['listen','read'].includes(w.exercise)?w.meaning:w.spelling,
      })),...(deferred?{finishedAt}:{})});
      if(deferred)expect(result).toMatchObject({day:calendar.shanghaiDate(new Date(finishedAt)),submittedDay:calendar.shanghaiDate()});
    };
    return {p,wallet,service,task,status,review,learn};
  }

  it.each([false,true])('keeps earned review progress after learning new words (offline receipt %s)',async deferred=>{
    const {p,wallet,service,task,status,review,learn}=await beginnerMission();
    await review();await review();await review();
    expect(await status()).toMatchObject({progress:3,claimable:true});
    await learn(deferred);
    expect(await status()).toMatchObject({progress:3,claimable:true});
    const day=calendar.shanghaiDate(),before=await wallet.getBalance(p.id);
    const claim=()=>service.claimTask(p.id,task,day);
    const pair=await Promise.all([claim(),claim()]);
    expect(pair.filter(r=>!r.already)).toHaveLength(1);
    await db.dailyTaskDef.update({where:{id:task},data:{active:false,title:'旧任务',target:8,reward:99}});
    expect(await status()).toMatchObject({target:3,reward:20,progress:3,claimed:true,claimable:false,title:'复习答对三次'});
    const nextDay=calendar.addDays(day,1);
    const clock=jest.spyOn(calendar,'shanghaiDate').mockReturnValue(nextDay);
    try {
      expect(await claim()).toMatchObject({day,already:true,reward:20});
      await db.dailyTaskDef.update({where:{id:task},data:{active:true,target:3}});
      expect(await status()).toMatchObject({progress:0,claimed:false,claimable:false});
      await review();await review();
      expect(await status()).toMatchObject({progress:1,claimable:false});
      await expect(service.claimTask(p.id,task,nextDay)).rejects.toThrow('还差 2 次');
    } finally {clock.mockRestore();}
    const ledger=await db.walletLedger.findMany({where:{childId:p.id,eventId:{startsWith:'task:'}}});
    expect(ledger).toMatchObject([{delta:20,balanceAfter:before+20}]);
  });

  it('preserves partial progress but requires distinct answers after the threshold, even on a different client',async()=>{
    const {p,service,task,status,review,learn}=await beginnerMission();
    await review();await review();
    expect(await status()).toMatchObject({progress:2,claimable:false});
    await learn();await review();await review();
    const other=new MissionService(db,new WalletService(db));
    expect((await other.status(p.id)).tasks.find(t=>t.id===task)).toMatchObject({progress:2,claimable:false});
    await expect(service.claimTask(p.id,task)).rejects.toThrow('还差 1 次');
    await review(1);
    expect(await status()).toMatchObject({progress:3,claimable:true});
    expect(await other.claimTask(p.id,task)).toMatchObject({already:false,reward:20});
  });

  it('keeps claimed rewards visible without trusting damaged or incomplete saved task terms',async()=>{
    const {p,service,task,status}=await beginnerMission();
    const day=calendar.shanghaiDate();
    const where={childId_taskId_day:{childId:p.id,taskId:task,day}};
    const prior=await db.dailyTaskDef.findUniqueOrThrow({where:{id:task}});
    await db.dailyTaskClaim.create({data:{childId:p.id,taskId:task,day,reward:20}});
    await db.dailyTaskDef.update({where:{id:task},data:{title:'当前名称',reward:88,target:6}});
    for (const snapshot of [null,'{','null',JSON.stringify({def:{id:task}}),
      JSON.stringify({def:{...prior,title:{}}}),JSON.stringify({def:{...prior,target:-1}}),
      JSON.stringify({def:{...prior,id:'different'}})]) {
      await db.dailyTaskClaim.update({where,data:{snapshot}});
      expect(await status()).toMatchObject({title:'当前名称',target:6,progress:6,reward:20,claimed:true,claimable:false});
    }
    await db.dailyTaskDef.update({where:{id:task},data:{active:false}});
    expect(await status()).toMatchObject({title:'当前名称',reward:20,claimed:true});
    expect(await service.claimTask(p.id,task,day)).toMatchObject({already:true,reward:20});
    expect(await db.walletLedger.count({where:{childId:p.id}})).toBe(0);
  });

  it('retains imported misses until mastery without inflating the weekly report or a sibling’s history',async()=>{
    const p=await learner(3,1);
    const wordId=words[0].id, childId=p.id;
    const siblingId=randomUUID();
    await db.child.create({data:{id:siblingId,parentId:p.id,nickname:'同户乙',grade:book.grade,textbookId:book.id}});
    const sibling={...p,currentChildId:siblingId};
    const where={childId_wordId:{childId,wordId}};
    const due=new Date(Date.now()-DAY_MS);
    // Offline imports retain pending misses and the memory stage, not a
    // synthetic answer history. The weekly figures must only use new attempts.
    await db.reviewState.update({where,data:{fromArchive:true,exposureUnknown:true,lapses:4,nextReviewAt:due,lastStudiedAt:null}});
    await db.reviewState.create({data:{childId:siblingId,wordId,fromArchive:true,lapses:2,nextReviewAt:due}});
    await db.wrongWord.createMany({data:[{childId,wordId,wrongCount:4},{childId:siblingId,wordId,wrongCount:2}]});
    const review=async (correct:boolean)=>{
      const pack=await study.start(p,{mode:'review',focus:'rewrite',wordIds:[wordId]});
      const dto={sessionId:pack.sessionId,answers:[{wordId,answer:correct?words[0].spelling:'—'}]};
      await study.submit(p,dto);
      await study.submit(p,dto);
    };
    expect((await study.wrongWords(p)).items[0].wrongCount).toBe(4);
    expect((await reports.weekly(p)).wrongTop).toHaveLength(0);
    await review(false);
    expect((await study.wrongWords(p)).items[0].wrongCount).toBe(5);
    expect((await study.review(p)).mistakeWords?.[0].wrongCount).toBe(5);
    expect((await reports.weekly(p)).wrongTop).toMatchObject([{wrongCount:1}]);
    await db.reviewState.update({where,data:{nextReviewAt:due}});
    await review(true);
    expect((await study.wrongWords(p)).items[0].wrongCount).toBe(5);
    await db.reviewState.update({where,data:{nextReviewAt:due}});
    await review(true);
    expect((await study.wrongWords(p)).items).toHaveLength(0);
    await review(false);
    expect((await study.wrongWords(p)).items[0].wrongCount).toBe(1);
    expect((await reports.weekly(p)).wrongTop).toMatchObject([{wrongCount:2}]);
    expect((await study.wrongWords(sibling)).items[0].wrongCount).toBe(2);
    expect((await reports.weekly(sibling)).wrongTop).toHaveLength(0);
  });

  it('leaves a damaged unit receipt untouched when a family reopens it',async()=>{
    const p=await learner(3);
    const open=()=>study.start(p,{mode:'normal',focus:'unitTest',unitId:unit.id});
    const pack=await open();
    const input={sessionId:pack.sessionId,answers:pack.words.map(w=>({wordId:w.id,answer:'—'}))};
    const score=await study.submit(p,input);
    const broken=JSON.stringify({...score,unitTest:{unitId:unit.id,title:unit.title,wrongs:[null]}});
    const where={id:pack.sessionId};
    const original=await db.practiceSession.update({where,data:{result:broken}});
    await expect(open()).rejects.toMatchObject({status:409});
    await expect(study.submit(p,input)).rejects.toMatchObject({status:409});
    expect(await db.practiceSession.findUniqueOrThrow({where})).toEqual(original);
  });

  it('restores the review allowance, omits unused audio choices, and retains the seventeenth checkpoint',async()=>{
    const p={...await learner(2),deviceId:'fixture'};
    await db.child.update({where:{id:p.id},data:{reviewLimitPerDay:1}});
    const sync=new ContinuityService(db);
    for(let i=0;i<17;i++){
      const packet=await study.start(p,{mode:'review',focus:'dictation',unitId:unit.id});
      expect(packet).toMatchObject({creditableReviews:1});
      await sync.save(p,{sessionId:packet.sessionId,version:0,route:'review|'+unit.id+'|dictation|',editId:randomUUID(),
        state:{steps:packet.words.map((_,word)=>({word,retry:false})),cursor:0,answers:[],typed:'h',title:packet.title}});
      if(i===0){
        const detail=await sync.detail(p,packet.sessionId);
        expect(detail.packet.creditableReviews).toBe(1);
        expect(detail.packet.choicePool).toBeUndefined();
      }
    }
    expect((await sync.list(p)).open).toHaveLength(17);
  });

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
    expect(report.training?.find(v=>v.focus==='writeSkill')).toMatchObject({correct:3,supported:1,hinted:1,guidedChoice:0});
    expect(report.training?.find(v=>v.focus==='buildSkill')).toMatchObject({correct:3,supported:0,hinted:0,guidedChoice:3});
    expect(report.studiedCount).toBe(15);
    expect(report.trainingBreakdown).toMatchObject({silentReading:1,other:0,freshAttempted:3,freshCorrect:3});
    const repeated=await study.start(parent,{mode:'review',focus:'useSkill'});
    await study.submit(parent,{sessionId:repeated.sessionId,answers:repeated.words.map(w=>({wordId:w.id,answer:w.spelling}))});
    expect((await reports.weekly(parent)).trainingBreakdown).toMatchObject({freshAttempted:3,freshCorrect:3});
    expect((await reports.weekly(await learner(2))).training?.every(v=>v.attempted===0)).toBe(true);
  });
  it('protects an edited word from a late old paper and preserves valid answers',async()=>{
    const p=await learner(3);
    const pack=await study.start(p,{mode:'review',focus:'writeSkill'});
    const first=pack.words[0];
    const previous=await db.reviewState.findFirstOrThrow({where:{childId:p.id,wordId:first.id}});
    const change=(spelling:string,meaning:string)=>db.word.update({where:{id:first.id},data:{spelling,meaning}});
    try {
      await change('window','窗户');
      const result=await study.submit(p,{sessionId:pack.sessionId,answers:pack.words.map(w=>({wordId:w.id,answer:w.spelling}))});
      expect(result).toMatchObject({correct:3,changedWords:1,uncreditedAnswers:1,practicedReviews:2,earnedPoints:10});
      expect(await db.reviewState.findFirstOrThrow({where:{childId:p.id,wordId:first.id}})).toEqual(previous);
      expect(await db.studyAttempt.count({where:{childId:p.id,wordId:first.id}})).toBe(0);
    } finally {await change(first.spelling,first.meaning)}
  });
  it('respects authored classroom sentences instead of adding an unrelated stock exercise',()=>{
    const source=pepWords.find(w=>w.spelling==='book'&&w.meaning==='书')!;
    expect(editorialPrompt(toPublicWord(source))).toContain('_____');
    expect(editorialPrompt(toPublicWord({...source,example:'I put the book near the lamp.'}))).toBeUndefined();
    expect(editorialPrompt(toPublicWord({...source,id:'custom-book'}))).toBeUndefined();
  });
  it('grades the requested fixed word in a phrase without penalizing sentence-initial casing',async()=>{
    const p=await learner(1,0);
    const source=pepWords.find(w=>w.spelling==='fill … with …')!;
    const w={...source,id:'pep-g7-fill-'+randomUUID(),unitId:unit.id};
    await db.word.create({data:w});
    try {
      await db.reviewState.create({data:{childId:p.id,wordId:w.id,nextReviewAt:new Date()}});
      const pack=await study.start(p,{mode:'review',focus:'useSkill'});
      expect(pack.words).toHaveLength(1);
      expect(pack.words[0]).toMatchObject({exercise:'context',contextAnswer:'Fill',contextPrompt:'_____ the basket with apples.'});
      const payload={sessionId:pack.sessionId,answers:[{wordId:w.id,answer:'fill'}]};
      expect(await study.submit(p,payload)).toMatchObject({correct:1,independentCorrect:1});
      expect(await study.submit(p,payload)).toMatchObject({correct:1,independentCorrect:1});
      expect(await db.studyAttempt.count({where:{childId:p.id,wordId:w.id,correct:true}})).toBe(1);
      const stats=await reports.weekly(p);
      expect(stats.training?.find(t=>t.focus==='useSkill')).toMatchObject({correct:1,attempted:1});
    }finally{
      await db.parent.delete({where:{id:p.id}});
      await db.word.delete({where:{id:w.id}});
    }
  });
  it('uses the case required by the sentence and distinguishes explicitly named variants',()=>{
    for (const key of ['who','it','may']) {
      const w=toPublicWord(pepWords.find(row=>row.spelling===key)!);
      const cue=makeContextPrompt(w.spelling,w.example);
      expect(cue).toMatch(/^_____/);
      expect(judgeZhToEn(key[0].toUpperCase()+key.slice(1),key,[],w.meaning,false,true,cue)).toBe(true);
      expect(judgeZhToEn(key.toUpperCase(),key,[],w.meaning,false,true,cue)).toBe(false);
    }
    const pairs=[['apologize','apologise'],['center','centre'],['license','licence'],['dialog','dialogue']];
    for (const pair of pairs) {
      for (const [index,s] of pair.entries()) {
        const target=pepWords.find(w=>w.spelling===s&&/美式|英式|完整拼写|简写/.test(w.meaning))!;
        expect(judgeZhToEn(pair[1-index],s,[],target.meaning)).toBe(false);
        expect(judgeZhToEn(s,s,[],target.meaning)).toBe(true);
      }
    }
    expect(judgeZhToEn('color','colour',[],'颜色')).toBe(true);
  });
  it('records independent context streaks for younger children doing an optional drill',async()=>{
    const p=await learner(3);
    const past=new Date(Date.now()-2*DAY_MS);
    await db.wordSkillState.createMany({data:words.map(w=>({childId:p.id,wordId:w.id,skill:'context',attempts:1,independentStreak:1,lastAt:past,lastIndependentAt:past,dueAt:past}))});
    const pack=await study.start(p,{mode:'review',focus:'useSkill'});
    await study.submit(p,{sessionId:pack.sessionId,answers:pack.words.map(w=>({wordId:w.id,answer:w.spelling}))});
    expect(await db.wordSkillState.count({where:{childId:p.id,skill:'context',independentStreak:2}})).toBe(3);
  });
  it('detects unverified late submissions and does not infer clean exposure from an import',async()=>{
    const imported=await learner(7);
    await db.reviewState.updateMany({where:{childId:imported.id},data:{lastStudiedAt:null,exposureUnknown:true}});
    const packet=await study.start(imported,{focus:'recall',mode:'review'});
    const answers=packet.words.map(w=>({wordId:w.id,answer:words.find(item=>item.id===w.id)!.spelling}));
    await study.submit(imported,{sessionId:packet.sessionId,answers});
    const before=await reports.weekly(imported);
    expect(before.recallPace?.tested).toBe(0);
    expect(before.recallWindows[0]).toMatchObject({unknownExposure:3,cleanSample:0,cleanCorrect:0});
    const p=await learner(7);
    const late=await study.start(p,{mode:'review',focus:'recall'});
    const earlier=Date.now()-2*DAY_MS;
    await db.practiceSession.update({where:{id:late.sessionId},data:{createdAt:new Date(earlier)}});
    await db.reviewState.updateMany({where:{childId:p.id},data:{createdAt:new Date(earlier-7.2*DAY_MS)}});
    expect(await study.submit(p,{sessionId:late.sessionId,answers,finishedAt:earlier+2000}))
      .toMatchObject({outsideWindow:3,lateSyncPending:3,independentCorrect:0,earnedPoints:0});
    expect((await reports.weekly(p)).recallWindows[0]).toMatchObject({late:0,lateSyncPending:3,cleanSample:0});
  });
  it('uses a separate supplementary exercise and keeps the original 40-word score',async()=>{
    const p=await learner(7);
    const unitId='new-unit-'+randomUUID();
    await db.unit.create({data:{id:unitId,title:'Test unit',order:99,textbookId:book.id,free:true}});
    const pack=Array.from({length:43},(_,i)=>({id:unitId+'-'+(43-i),unitId,spelling:'word'+i,meaning:'词'+i,example:'',phonetic:'',sortOrder:i}));
    await db.word.createMany({data:pack});
    const yesterday=new Date(Date.now()-7.2*DAY_MS);
    await db.reviewState.createMany({data:pack.map(w=>({childId:p.id,wordId:w.id,createdAt:yesterday,lastStudiedAt:yesterday,nextReviewAt:yesterday}))});
    const home=await study.today(p);
    expect(home).toMatchObject({recallTotal:46,recallReady:5});
    const request={mode:'normal' as const,focus:'unitTest' as const,unitId};
    const test=await study.start(p,request);
    const issued=new Set(test.words.map(w=>w.id));
    expect(issued.size).toBe(40);
    const original=await study.submit(p,{sessionId:test.sessionId,answers:test.words.map(w=>({wordId:w.id,answer:'—'}))});
    expect(original).toMatchObject({total:40,correct:0,coverage:{tested:40,total:43,remaining:3}});
    const rehearsal=await study.start(p,{mode:'review',unitId,focus:'unitExtra'});
    expect(rehearsal.words.map(w=>w.id)).toEqual(pack.filter(x=>!issued.has(x.id)).map(x=>x.id));
    const input={sessionId:rehearsal.sessionId,answers:rehearsal.words.map(w=>({wordId:w.id,answer:w.spelling}))};
    const receipt=await study.submit(p,input);
    expect(receipt).toMatchObject({coverage:{tested:40,total:43,remaining:0,extra:3}});
    expect(await study.submit(p,input)).toEqual(receipt);
    expect(await study.start(p,request)).toMatchObject({completedTest:{total:40,correct:0,coverage:{extra:3,remaining:0}}});
  });
  it('tracks independent and assisted repeat review rewards separately without duplicating receipts',async()=>{
    const parent=await learner(3);
    for(const [focus,points] of [['readSkill',15],['writeSkill',15],['writeSkill',6],['readSkill',6],
      ['writeSkill',0],['readSkill',0]] as const) {
      const packet=await study.start(parent,{mode:'review',focus});
      const entry={sessionId:packet.sessionId,answers:packet.words.map(w=>({
        wordId:w.id,answer:focus==='writeSkill'?w.spelling:w.meaning,
      }))};
      const receipt=await study.submit(parent,entry);
      expect(receipt.earnedPoints).toBe(points);
      if(points===15)expect(receipt).not.toHaveProperty('reducedRewards');
      else expect(receipt).toHaveProperty('reducedRewards',3);
      expect(await study.submit(parent,entry)).toEqual(receipt);
    }
  });

  it('continues past sixty ineligible examples and avoids repetitive recognition payouts',async()=>{
    const p=await learner(2);
    const wordId=words[0].id;
    for(const amount of [15,6,0]){
      const a=await study.start(p,{mode:'review',focus:'readSkill'});
      expect(await study.submit(p,{sessionId:a.sessionId,answers:a.words.map(w=>({wordId:w.id,answer:w.meaning}))})).toMatchObject({earnedPoints:amount});
    }
    const w=await study.start(p,{mode:'review',focus:'writeSkill'});
    expect(await study.submit(p,{sessionId:w.sessionId,answers:w.words.map(x=>({wordId:x.id,answer:x.spelling}))})).toMatchObject({earnedPoints:15});
    await db.child.update({where:{id:p.id},data:{reviewLimitPerDay:12}});
    expect(await study.start(p,{mode:'review',focus:'useSkill'})).toMatchObject({creditableReviews:0});
    const unitId='sample-'+randomUUID();
    await db.unit.create({data:{id:unitId,title:'New',order:10,textbookId:book.id,free:true}});
    const batch=Array.from({length:60},(_,i)=>({id:unitId+i,unitId,spelling:'phrase '+i,meaning:'短语',example:'',phonetic:''}));
    await db.word.createMany({data:batch});
    await db.reviewState.createMany({data:batch.map(row=>({wordId:row.id,childId:p.id,nextReviewAt:new Date(0)}))});
    const eligible=await study.start(p,{mode:'review',focus:'useSkill'});
    expect(eligible.words.map(x=>x.id)).toContain(wordId);
  });
  it('keeps distinct words, practice attempts and later independent corrections separate',async()=>{
    const p=await learner(4);
    const [a,b,c,d]=await db.word.findMany({where:{retired:false},take:4});
    const day=calendar.shanghaiDate();
    const start=new Date(day+'T00:00:00+08:00').getTime();
    const attempt=(word:typeof a,n:number,correct=false)=>({
      id:randomUUID(),childId:p.id,wordId:word.id,day,correct,createdAt:new Date(start+n),
      spellingSnapshot:word.spelling,meaningSnapshot:word.meaning,answerSupport:'independent',review:n>4,
    });
    await db.studyAttempt.createMany({data:[
      attempt(a,1),attempt(b,2),attempt(c,3),attempt(d,4),
      attempt(a,5,true),{...attempt(b,6,true),answerSupport:'choice'},
      {...attempt(c,7,true),meaningSnapshot:c.meaning+'修订'},attempt(d,8,true),attempt(d,9),
      {...attempt(a,10),recallAssessment:true},{...attempt(b,11,true),diagnosticOnly:true},
    ]});
    expect(await reports.weekly(p)).toMatchObject({
      studiedCount:9,wrongWordCount:4,activeDays:1,
      practiceStats:{distinctWords:4,reviewAttempts:5,recoveredWords:1},
    });
  });

  it('reports distinct weekly wrong entries before ranking, without enlarging the five-card list',async()=>{
    const p=await learner(4),unitId='rank-'+randomUUID();
    await db.unit.create({data:{id:unitId,title:'Ranking',order:10,textbookId:book.id,free:true}});
    const items=pepWords.slice(0,10).map((w,i)=>({...w,id:unitId+i,unitId,retired:i===0}));
    await db.word.createMany({data:items});
    const day=calendar.shanghaiDate();
    const miss=(i:number)=>({id:randomUUID(),wordId:items[i].id,childId:p.id,day,rating:1,correct:false});
    await db.studyAttempt.createMany({data:[...items.slice(0,7).map((_,i)=>miss(i)),miss(0),
      {...miss(7),recallAssessment:true},{...miss(8),diagnosticOnly:true},{...miss(9),day:calendar.addDays(day,-7)}]});
    const report=await reports.weekly(p);
    expect(report).toMatchObject({studiedCount:8,wrongWordCount:7});
    if (!report.child) throw new Error('Expected a weekly report for the selected child');
    expect(report.wrongTop).toHaveLength(5);
    expect(report.wrongTop[0]).toMatchObject({id:items[0].id,wrongCount:2,retired:true});
    expect(report.wrongTop.filter(item=>!('retired' in item && item.retired))).toHaveLength(4);
  });
  it('retains retired history and separates different case-sensitive meanings in family flashcards',async()=>{
    const p=await learner(4);
    const unitId='contrast-'+randomUUID();
    await db.unit.create({data:{id:unitId,title:'Case',order:10,textbookId:book.id,free:true}});
    const pair=['who','WHO'].map(k=>({...pepWords.find(w=>w.spelling===k)!,id:unitId+k,unitId}));
    await db.word.createMany({data:pair});
    const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
    await db.studyAttempt.createMany({data:pair.map(w=>({id:randomUUID(),wordId:w.id,childId:p.id,day,exercise:'write',rating:1,correct:false}))});
    expect((await reports.weekly(p)).familyPractice).toHaveLength(2);
    await db.word.update({where:{id:pair[1].id},data:{retired:true}});
    const report=await reports.weekly(p);
    expect(report.wrongTop).toContainEqual(expect.objectContaining({spelling:'WHO',retired:true}));
    expect(report.familyPractice).toHaveLength(1);
  });
  it('uses a light check for early hints and fades recovered lapse penalties',()=>{
    const now=new Date();
    const data={box:4,intervalDays:7,ease:2.5,lapses:4,nextReviewAt:new Date(+now+6*DAY_MS),lastRating:3 as const};
    const state=applyRating(data,2,now,{productionStreak:3,unresolved:false,guidedFormat:false});
    expect(state).toMatchObject({box:4,intervalDays:2,lapses:4});
    const h={...data,wordId:'lesson',createdAt:new Date(+now-80*DAY_MS),lastStudiedAt:now,lastExerciseCorrect:true};
    expect(forgettingRisk({...h,recoveredDays:5},now).mistakes).toBeLessThan(forgettingRisk(h,now).mistakes);
    expect(forgettingRisk({...h,recoveredDays:5,lastExerciseCorrect:false},now).mistakes).toBeGreaterThan(forgettingRisk(h,now).mistakes);
    expect(pepWords.filter(w=>transferPrompt(w)).length).toBeGreaterThan(200);
  });
  it.each([['who','WHO'],['US','us'],['it','IT'],['polish','Polish'],['may','May'],['china','China'],['i','I']])(
    'distinguishes %s from %s in writing but accepts the matching lower-case tiles',(answer,word)=>{
      expect(judgeZhToEn(answer,word)).toBe(false);
      expect(judgeZhToEn(word,word)).toBe(true);
      expect(judgeZhToEn(word.toLowerCase(),word,[],'',false,false)).toBe(true);
    });
});
