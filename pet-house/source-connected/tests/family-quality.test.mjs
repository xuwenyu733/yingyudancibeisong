import { test } from 'node:test';
import assert from 'node:assert/strict';
import {createProfile,buildStats} from '../profile.mjs';
import {applyLifeAction,newLifeState} from '../life-engine.mjs';
import {starterKit,careerLevel,LIFE_CATALOG} from '../life-catalog.mjs';
import {ROOM_LESSON_STEPS} from '../room-language-lesson.mjs';
import {exportLifePhoto} from '../life-photo.mjs';

test('long gaps cannot inherit an old streak and makeup order cannot change the base reward',()=>{
  const run=before=>{
    const p=createProfile({storageAdapter:null});
    assert.equal(p.makeUp('2026-11-01','2026-11-02').ok,false);
    for(let day=1;day<=7;day++)p.checkIn('2026-11-0'+day);
    const makeup=()=>p.makeUp('2026-11-12','2026-11-13');
    if(before)makeup();
    const {points,exp}=p.checkIn('2026-11-13');
    if(!before)makeup();
    return {points,exp,streak:p.getState().streakDays};
  };
  assert.deepEqual(run(true),{points:3,exp:5,streak:2});
  assert.deepEqual(run(false),run(true));
  const stats=buildStats(['2026-12-01','2026-12-01','2026-12-03'],'2026-12-02');
  assert.equal(stats.monthDays,1);
  assert.equal(stats.last30Days,1);
});

test('a family with empty resources can grow the current order once without being given star credit',()=>{
 let state=newLifeState(),now=1000;
 const act=(type,other={})=>state=applyLifeAction(state,{type,...other},{now}).state;
 state.stars=0;state.seeds={carrot:0,mint:0,berry:0};state.inventory.flour=0;
 assert.deepEqual(starterKit(state),{seed:'carrot',extra:'flour'});
 act('starter-kit');assert.equal(state.stars,0);
 assert.throws(()=>act('starter-kit'));
 act('plant',{crop:'carrot',slot:0});assert.throws(()=>act('starter-kit'));
 now+=70000;act('harvest',{slot:0});act('cook',{id:'cookies'});
 assert.equal(starterKit(state),null);
 act('deliver',{id:'order-0'});assert.equal(state.stars,5);
});

test('assembling already-owned furniture can progress the craft goal only once',()=>{
 const state=newLifeState(),owned=LIFE_CATALOG.blueprints.map(b=>b.id);
 const action={type:'practice-craft',id:owned[0]};
 assert.throws(()=>applyLifeAction(state,action,{owned:[]}));
 const r=applyLifeAction(state,action,{owned});
 assert.equal(r.state.stats.crafted,1);
 assert.deepEqual(r.grants,[]);assert.deepEqual(r.state.inventory,state.inventory);
 assert.throws(()=>applyLifeAction(r.state,action,{owned}));
 assert.equal(careerLevel(45,'designer'),5);
});

test('text-only comparison gives a measurable independent clue',()=>{
 const check=ROOM_LESSON_STEPS.compare.stages[1];
 const heights=check.choices.slice(0,2).map(c=>Number(c.label.match(/[0-9]+/)[0]));
 assert(heights[1]>heights[0]);
});

test('a failed native draft export must not claim that a cloud copy exists',async()=>{
 const doc={defaultView:{crypto:globalThis.crypto,plus:{nativeObj:{Bitmap:class {loadBase64Data(x,yes,no){no()} clear(){}}},gallery:{save(){}}}}};
 await assert.rejects(exportLifePhoto({doc,image:'fixture',draft:true}),/草稿仍在本页/);
});
