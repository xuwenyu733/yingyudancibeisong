import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assign, summarize } from './pilot.mjs';

test('assigns anonymous participants evenly within each learning stage', ()=>{
  const roster = Array.from({length:12},(_,i)=>({id:'P-'+String(i+1).padStart(4,'0'),age:i<6?'1-2':'7-9'}));
  const groups=assign(roster,()=>0);
  for(const age of ['1-2','7-9']){
    for(const arm of ['baseline','adaptive','adaptive-room']) assert.equal(groups.filter(item=>item.age===age&&item.arm===arm).length,2);
  }
  assert.throws(()=>assign([{id:'P-0001',age:'1-2',name:'Name'}]),/匿名/);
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
