import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assign, summarize } from './pilot.mjs';
import { report } from './learning-checks.mjs';

test('assigns anonymous participants evenly within each learning stage', ()=>{
  const roster = Array.from({length:12},(_,i)=>({id:'P-'+String(i+1).padStart(4,'0'),age:i<6?'1-2':'7-9'}));
  const groups=assign(roster,()=>0);
  for(const age of ['1-2','7-9']){
    for(const arm of ['baseline','adaptive','adaptive-room']) assert.equal(groups.filter(item=>item.age===age&&item.arm===arm).length,2);
  }
  assert.throws(()=>assign([{id:'P-0001',age:'1-2',name:'Name'}]),/匿名/);
});
test('the planning and independent recall tables remain separate and never print participant identifiers',()=>{
  const pairs=[];
  for(const bookId of ['pep-g1a-v1','pep-g3a-v1','pep-g7a-v1','pep-g8b-v1','pep-g9-all-v1'])
    for(const limit of [1,10,30])for(const rhythm of ['fixed','weekend','absence','deferred','split'])for(const misses of [true,false]){
      const fixed={bookId,limit,rhythm,misses,maxBacklog:2,maxLateDays:.875,introducedBy30:10,introducedBy90:15,enabled:false};
      pairs.push({fixed,balanced:{...fixed,enabled:true,maxBacklog:0}});
    }
  const blank=report(pairs);
  assert.match(blank,/0\.875 → 0\.875/);
  assert.match(blank,/尚无回访记录/);
  assert.throws(()=>report(pairs.slice(1)),/缺少模拟/);
  assert.throws(()=>report([...pairs,pairs[0]]),/重复/);
  const people=[{id:'P-1001',age:'3-6',arm:'adaptive'}];
  const output=report(pairs,people,[{id:people[0].id,d7:{total:1,correct:1,independent:1,unassistedCorrect:1,assisted:0,excluded:0}}]);
  assert.match(output,/样本不足/);
  assert.doesNotMatch(output,/P-1001|100%/);
});
test('credits each child equally, reports missing checkpoints and separates room effects', ()=>{
  const people=[
    {id:'P-0001',age:'1-2',arm:'baseline'},
    {id:'P-0002',age:'1-2',arm:'adaptive'},
    {id:'P-0003',age:'1-2',arm:'adaptive-room'},
    {id:'P-0004',age:'1-2',arm:'adaptive-room'},
  ];
  const result = summarize(people,[
    {id:'P-0001',d7:{correct:3,total:5}},
    {id:'P-0002',d7:{correct:7,total:10}},
    {id:'P-0003',d7:{correct:8,total:10},transfer:{correct:3,total:5}},
  ]);
  assert.equal(result[0].adaptiveVsBaseline.d7.deltaPoints,10);
  assert.equal(result[0].roomVsAdaptive.d7.deltaPoints,10);
  assert.equal(result[0].arms['adaptive-room'].measures.d7.missed,1);
  assert.equal(result[0].roomVsAdaptive.transfer,null);
  assert.equal(result[0].arms['adaptive-room'].measures.d7.coveragePercent,50);
  assert.equal(result[0].arms['adaptive-room'].pairedDays.changePoints,null);
  assert.ok(result[0].cautions.length);
  const complete = summarize(people,[
    {id:'P-0003',d7:{correct:4,total:10},d30:{correct:3,total:5},activeMinutes:0},
    {id:'P-0004',d7:{correct:8,total:10}},
  ]);
  assert.deepEqual(complete[0].arms['adaptive-room'].pairedDays,{participants:1,missingEither:1,changePoints:20});
  assert.equal(complete[0].arms['adaptive-room'].timedParticipants,0);
  assert.equal(complete[0].arms['adaptive-room'].unknownTiming,2);
  assert.equal(complete[2].arms['adaptive-room'].measures.d7.coveragePercent,null);
  assert(!JSON.stringify(complete).includes('P-000'));
  assert.throws(()=>summarize(people,[{id:'P-0001',d7:{correct:9,total:8}}]),/首答成绩/);
});

test('small transfer samples, matched forms and independent scores are explicit and reproducible',()=>{
 const assignment=Array.from({length:30},(_,i)=>({id:'P-'+(1000+i),age:'3-6',arm:['baseline','adaptive','adaptive-room'][i%3]}))
 const input=assignment.map(({id},i)=>({id,activeMinutes:0,activeDays:3,voluntaryDays:2,roomTasks:1,
   d7:{correct:3,total:4,form:'A',independent:2,unassistedCorrect:1,assisted:2,excluded:0},
   d30:{correct:2,total:4,form:'A'},transfer:i<3?{total:1,correct:1}:null}))
 const a=summarize(assignment,input)
 assert.deepEqual(a,summarize(assignment,input))
 assert.equal(a[0].adaptiveVsBaseline.transfer.deltaPoints,null)
 assert.equal(a[0].arms.baseline.forms.same.n,10)
 assert.equal(a[0].arms.baseline.measures.d7.independentRate,50)
 assert.equal(a[0].arms.baseline.unpromptedDayPercent,66.67)
 assert.equal(a[0].arms.baseline.timedParticipants,0)
 assert.equal(a[0].roomVsAdaptive.d7.standardizedPoints,0)
 input[0].d7.independent=9
 assert.throws(()=>summarize(assignment,input),/数量/)
})

test('independent recall distinguishes assistance, exclusions and missing measurements from incorrect responses',()=>{
 const roster=Array.from({length:30},(_,i)=>({id:'P-'+(2000+i),age:'3-6',arm:['baseline','adaptive','adaptive-room'][i%3]}));
 const results=roster.map(({id,arm})=>({
   id,
   d7:arm==='baseline'?{total:10,correct:6,independent:10,unassistedCorrect:6,assisted:0,excluded:0,form:'A'}
    :{total:10,correct:8,independent:4,unassistedCorrect:2,assisted:5,excluded:1,exclusion:'late',form:'A'},
   d30:{total:10,correct:7,independent:10,unassistedCorrect:7,assisted:0,excluded:0,form:'A'}
 }));
 const [summary]=summarize(roster,results);
 assert.equal(summary.adaptiveVsBaseline.d7.deltaPoints,20);
 assert.equal(summary.independentRecall.adaptiveVsBaseline.d7.deltaPoints,-10);
 assert.equal(summary.independentRecall.adaptiveVsBaseline.d7.standardizedPoints,-10);
 assert.equal(summary.independentRecall.arms.adaptive.paired.sameFormChangePoints,20);
 results[1].d7={total:5,correct:4};
 results[4].d7={total:5,correct:4,independent:0,assisted:5,excluded:0,unassistedCorrect:0};
 delete results[7].d7;
 results[10].d30.form='B';
 const strict=summarize(roster,results)[0].independentRecall;
 assert.deepEqual(strict.arms.adaptive.d7,{participants:7,noIndependent:1,missing:1,noBreakdown:1,coveragePercent:70,
    correctPercent:50,independentItems:28,assistedItems:40,excludedItems:7});
 assert.equal(strict.arms.adaptive.paired.sameForm,6);
 assert.equal(strict.arms.adaptive.paired.differentOrUnknown,1);
 assert.equal(strict.adaptiveVsBaseline.d7.deltaPoints,null);
 assert.equal(strict.adaptiveVsBaseline.d7.standardizedPoints,null);
 assert.equal(strict.adaptiveVsBaseline.d7.confidence95,null);
 assert.ok(!JSON.stringify(strict).includes('P-'));
 assert.throws(()=>assign([{id:['P-0001'],age:'1-2'}]),/匿名/);
 assert.throws(()=>summarize(roster,[{id:roster[0].id,d7:{...results[0].d7,exclusion:'free text'}}]),/排除/);
});
