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
  assert.throws(()=>summarize(people,[{id:'P-0001',d7:{correct:9,total:8}}]),/首答成绩/);
});
