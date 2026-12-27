import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAdaptiveQuality} from '../adaptive-quality.mjs';
import {createRoomLessonState,currentRoomLessonStep,answerRoomLesson,advanceRoomLesson,parseRoomLessonState,ROOM_LESSONS} from '../room-language-lesson.mjs';
import {applyLifeAction,newLifeState,validateLifeState} from '../life-engine.mjs';
import {storyStep,LIFE_CATALOG} from '../life-catalog.mjs';

test('a single interrupted frame does not penalize rendering, sustained activity slower than 4 fps does',()=>{
 const run=values=>{
  const q=createAdaptiveQuality({pixelRatio:1.5,maxFPS:60});let now=0;
  for(const interval of values)q.sample({now:now+=interval,interval,cost:interval*.3});
  return q.getState().level;
 };
 for(const ms of [250,251,300,600])assert.equal(run(Array(200).fill(ms)),2);
 assert.equal(run([300,...Array(200).fill(16)]),0);
 const paused=createAdaptiveQuality();
 for(let now=0;now<90000;now+=1000)paused.sample({now,interval:1000,cost:25,active:true});
 assert.equal(paused.getState().level,0);
 const hidden=createAdaptiveQuality();
 for(let now=0;now<90000;now+=300)hidden.sample({now,interval:300,cost:180,active:false});
 assert.equal(hidden.getState().level,0);
 assert.equal(run(Array(100).fill(1000)),2);
});

test('real garden actions count the same before and after picking the gardener job',()=>{
 for(const start of [true,false]) {
  let s=newLifeState(),now=Date.now();
  const act=action=>{s=applyLifeAction(s,action,{now}).state;};
  const pick=()=>act({type:'choose-job',id:'gardener'});
  if(start)pick();
  for(const slot of [0,1,2]){
    act({type:'plant',slot,crop:'carrot'});act({type:'water',slot});
  }
  pick();assert.equal(s.xp.gardener,6);
  act({type:'claim-career',id:'gardener-water'});
  now+=200000;
  for(const slot of [0,1])act({type:'harvest',slot});
  delete s.stats.planted;delete s.stats.harvestRounds;
  s=validateLifeState(s);
  assert.equal(s.stats.planted,3);assert.equal(s.stats.harvestRounds,2);
  pick();pick();assert.equal(s.xp.gardener,10);
  assert.deepEqual(s.careerClaims,['gardener-water']);
 }
});

test('neighbor story choices give a real optional route and rejoin without duplicate gifts',()=>{
 const now=Date.now();
 const act=(state,choice)=>applyLifeAction(state,{type:'story-next',choice},{now,photoCount:1});
 const paths=LIFE_CATALOG.chapters[0].steps[0].choices.map(choice=>act(newLifeState(),choice));
 assert.notEqual(paths[0].message,paths[1].message);
 const fast=paths[0].state,tour=paths[1].state;
 assert.notEqual(storyStep(tour.story).text,storyStep(fast.story).text);
 assert.throws(()=>act(tour,'地毯'),/哪件家具/);
 const back=act(tour,'台灯');assert.equal(back.gifts.length,0);
 assert.deepEqual(storyStep(back.state.story),storyStep(fast.story));
 for(const s of [fast,back.state]){
  s.quests.welcome={accepted:true,completed:true};
  const last=act(act(s).state);
  assert.equal(last.gifts.length,1);
  assert.equal(last.state.story.completed.length,1);
 }
});

test('refresh retains a layout, new attempts vary it, position instructions keep their fixed layout',()=>{
 const patterns=new Map();
 for(const [activity,lesson]of Object.entries(ROOM_LESSONS)){
  const layouts=new Set();patterns.set(activity,layouts);
  for(let n=1;n<=18;n++){
   let s=createRoomLessonState(activity,'11111111-1111-4111-8111-'+String(n).padStart(12,'0'),1000);
   const order=[];
   while(s.stepIndex<lesson.steps.length){
    const task=currentRoomLessonStep(s),stage=task.stages[s.actionIndex];
    assert.deepEqual(currentRoomLessonStep(parseRoomLessonState(JSON.stringify(s),activity)),task);
    if(stage.correct==='plant-tall')assert.deepEqual(stage.choices.map(c=>c.id),['plant-short','plant-tall','plant-equal']);
    order.push(stage.choices.findIndex(x=>x.id===stage.correct));
    const result=answerRoomLesson(s,stage.correct);
    s=result.result==='correct'?advanceRoomLesson(result.state,2000):result.state;
   }
   layouts.add(order.join(','));
  }
  assert(layouts.size>1,activity);
 }
});
