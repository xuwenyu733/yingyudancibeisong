import test from 'node:test';
import assert from 'node:assert/strict';
import {newLifeState,applyLifeAction,validateLifeState} from '../life-engine.mjs';
import {LIFE_CATALOG as C,currentLifeOrder,careerGoalHint,lifeItemName} from '../life-catalog.mjs';
const now=Date.UTC(2026,10,6),context={now,owned:[],placed:['table','lamp','floor-pot'],photoCount:0};
const act=(state,action,extra={})=>applyLifeAction(state,action,{...context,...extra});
test('starter packs are isolated and a rejected operation never mutates input',()=>{const a=newLifeState(),b=newLifeState();a.inventory.wood=0;const before=JSON.stringify(a);assert.throws(()=>act(a,{type:'craft',id:'reading-shelf'}));assert.equal(JSON.stringify(a),before);assert.equal(b.inventory.wood,8);});
test('a decoration quest must be accepted, checks the actual floor, and awards only once',()=>{let s=newLifeState();assert.throws(()=>act(s,{type:'claim-quest',id:'welcome'}));s=act(s,{type:'accept-quest',id:'welcome'}).state;assert.throws(()=>act(s,{type:'claim-quest',id:'welcome'},{placed:['table']}));const first=act(s,{type:'claim-quest',id:'welcome'});assert.equal(first.gifts.length,1);assert.equal(first.state.stars,s.stars+4);const replay=act(first.state,{type:'claim-quest',id:'welcome'});assert.deepEqual(replay.state,first.state);assert.equal(replay.gifts.length,0);});
test('owned furniture left in storage does not satisfy a placed-furniture commission',()=>{const s=act(newLifeState(),{type:'accept-quest',id:'forest'}).state;assert.throws(()=>act(s,{type:'claim-quest',id:'forest'},{owned:['clover-planter','reading-shelf'],placed:[]}));assert.equal(act(s,{type:'claim-quest',id:'forest'},{placed:['clover-planter','reading-shelf']}).state.stats.quests,1);});
test('wall drawing quest requires saved strokes',()=>{const s=act(newLifeState(),{type:'accept-quest',id:'drawing'}).state;assert.throws(()=>act(s,{type:'claim-quest',id:'drawing'}));assert.equal(act(s,{type:'claim-quest',id:'drawing'},{hasDrawing:true}).gifts.length,1);});
test('complete themed furniture sets grant one cosmetic prize without consuming furniture',()=>{const s=newLifeState(),set=C.sets[0];assert.throws(()=>act(s,{type:'claim-set',id:set.id}));const result=act(s,{type:'claim-set',id:set.id},{owned:set.items});assert.equal(result.state.sets.length,1);assert.equal(result.gifts.length,1);assert.equal(act(result.state,{type:'claim-set',id:set.id},{owned:set.items}).gifts.length,0);});
test('crafting consumes exact materials and produces real catalog furniture; existing ownership is free',()=>{const s=newLifeState(),r=act(s,{type:'craft',id:'clover-planter'});assert.deepEqual(r.grants,['clover-planter']);assert.equal(r.state.inventory.wood,s.inventory.wood-2);assert.equal(r.state.inventory.pigment,s.inventory.pigment-1);const repeat=act(r.state,{type:'craft',id:'clover-planter'},{owned:['clover-planter']});assert.deepEqual(repeat.state,r.state);assert.deepEqual(repeat.grants,[]);});
test('story chapters unlock the later star and candy furniture blueprints',()=>{assert.throws(()=>act(newLifeState(),{type:'craft',id:'star-lamp'}));const s=newLifeState();s.story={chapter:1,step:0,choices:[],completed:[C.chapters[0].id]};assert.deepEqual(act(s,{type:'craft',id:'star-lamp'}).grants,['star-lamp']);assert.throws(()=>act(s,{type:'craft',id:'candy-tree'}));});
test('material purchases have bounded integer quantities and never spend learning points',()=>{const s=newLifeState();for(const quantity of [-1,0,1.5,21])assert.throws(()=>act(s,{type:'buy-material',id:'wood',quantity}));const r=act(s,{type:'buy-material',id:'wood',quantity:3});assert.equal(r.state.stars,6);assert.equal(r.state.inventory.wood,11);assert.equal(Object.hasOwn(r.state,'balance'),false);});
test('plant, water once, wait for server maturity, harvest once, and retain crop after missed time',()=>{let s=act(newLifeState(),{type:'plant',slot:0,crop:'carrot'}).state;s=act(s,{type:'water',slot:0}).state;const twice=act(s,{type:'water',slot:0});assert.equal(twice.state.stats.watered,1);assert.throws(()=>act(s,{type:'harvest',slot:0},{now:now+59999}));const mature=act(s,{type:'harvest',slot:0},{now:now+86400000});assert.equal(mature.state.inventory.carrot,3);assert.equal(mature.state.plots[0],null);assert.throws(()=>act(mature.state,{type:'harvest',slot:0}));});
test('three crops have distinct seeds and invalid slots cannot consume any',()=>{const s=newLifeState();for(const slot of [-1,3,'0'])assert.throws(()=>act(s,{type:'plant',slot,crop:'berry'}));assert.throws(()=>act(s,{type:'plant',slot:0,crop:'not-a-crop'}));assert.equal(s.seeds.berry,3);});
test('cooking and delivery consume actual ingredients and the current order can be fulfilled only once',()=>{let s=newLifeState();assert.throws(()=>act(s,{type:'cook',id:'cookies'}));s.inventory.carrot=2;s=act(s,{type:'cook',id:'cookies'}).state;assert.equal(s.inventory.carrot,0);assert.equal(s.inventory.flour,3);assert.equal(s.inventory.cookies,1);const order=currentLifeOrder(s),done=act(s,{type:'deliver',id:order.id});assert.equal(done.state.inventory.cookies,0);assert.equal(done.state.stars,s.stars+5);assert.throws(()=>act(done.state,{type:'deliver',id:order.id}));});
test('switching careers keeps experience and recognizes activities completed before choosing a career',()=>{const s=newLifeState();s.stats.crafted=3;const first=act(s,{type:'choose-job',id:'designer'}).state;assert.equal(first.xp.designer,6);const next=act(first,{type:'choose-job',id:'gardener'}).state;assert.equal(next.xp.designer,6);assert.equal(act(next,{type:'choose-job',id:'designer'}).state.xp.designer,6);});
test('career tasks unlock a hat and trophy once, and wearing an unearned job hat is rejected',()=>{let s=newLifeState();assert.throws(()=>act(s,{type:'wear-career',id:'chef'}));s.stats.crafted=1;s=act(s,{type:'choose-job',id:'designer'}).state;const prize=act(s,{type:'claim-career',id:'designer-craft'});assert.equal(prize.gifts.length,1);assert.deepEqual(prize.state.outfits,['designer']);assert.equal(act(prize.state,{type:'wear-career',id:'designer'}).outfitHat,'designer');assert.equal(act(prize.state,{type:'claim-career',id:'designer-craft'}).gifts.length,0);});
test('story choices and requirements are persisted and cannot skip a chapter',()=>{let s=newLifeState();assert.throws(()=>act(s,{type:'story-next',choice:'skip'}));s=act(s,{type:'story-next',choice:C.chapters[0].steps[0].choices[0]}).state;assert.throws(()=>act(s,{type:'story-next'}));s.quests.welcome={accepted:true,completed:true};s=act(s,{type:'story-next'}).state;assert.throws(()=>act(s,{type:'story-next'}));const last=act(s,{type:'story-next'},{photoCount:1});assert.equal(last.state.story.chapter,1);assert.equal(last.state.story.choices.length,1);assert.equal(last.gifts.length,1);});
test('restoring earlier room decoration can recover awarded objects without reissuing materials',()=>{let s=act(newLifeState(),{type:'accept-quest',id:'welcome'}).state;s=act(s,{type:'claim-quest',id:'welcome'}).state;s=act(s,{type:'craft',id:'clover-planter'}).state;const recovered=act(s,{type:'restore-rewards'});assert.deepEqual(recovered.state,s);assert.deepEqual(recovered.grants,['clover-planter']);assert.equal(recovered.gifts[0].id,'life-quest-welcome');});
test('corrupt stored life data is rejected rather than replaced with a new starter pack',()=>{const s=newLifeState();s.inventory.wood=-1;assert.throws(()=>validateLifeState(s));const missing=newLifeState();delete missing.stats.crafted;assert.throws(()=>validateLifeState(missing));});

test('career help agrees with each task goal and shows each missing requirement independently',()=>{
 const order=C.careerTasks.find(task=>task.id==='chef-order');
 assert.equal(careerGoalHint(order,1,7),'再送 2 份订单，还差 1 点经验');
 assert.equal(careerGoalHint(order,3,7),'还差 1 点经验');
 assert.equal(careerGoalHint(order,2,9),'再送 1 份订单');
 assert.equal(lifeItemName('stars'),'小屋星星');
 for(const task of C.careerTasks){
  const s=newLifeState();s.job=task.job;
  for(const n of [task.need-1,task.need,task.need+1])for(const xp of [task.xp-1,task.xp]){
   s.stats[task.stat]=n;s.xp[task.job]=xp;
   const hint=careerGoalHint(task,n,xp),take=()=>act(s,{type:'claim-career',id:task.id});
   if(n<task.need||xp<task.xp){
    assert.ok(hint);assert.throws(take,/目标或职业经验还不足/);
   }else{assert.equal(hint,'');assert.ok(take().state.careerClaims.includes(task.id));}
  }
 }
});

test('only intermediate chapters promise another story, and the final souvenir is not repeated',()=>{
 let s=newLifeState();
 s.quests.welcome={accepted:true,completed:true};
 Object.assign(s.stats,{harvested:3,delivered:1,crafted:1,sets:1,'harvest-berry':1,'delivery-juice':1});
 for(const [i,chapter]of C.chapters.entries()){
  let result;
  for(const step of chapter.steps){
   result=act(s,{type:'story-next',choice:step.choices?.[0]},{photoCount:1});
   s=result.state;
  }
  assert.equal(result.gifts.length,1);
  assert.equal(result.message.includes('新的故事'),i<C.chapters.length-1);
  if(i===C.chapters.length-1)assert.match(result.message,/全部故事都完成啦/);
 }
 const replay=act(s,{type:'story-next'},{photoCount:1});
 assert.equal(replay.gifts.length,0);assert.equal(replay.state.stars,s.stars);
 assert.doesNotMatch(replay.message,/新的故事/);
});
