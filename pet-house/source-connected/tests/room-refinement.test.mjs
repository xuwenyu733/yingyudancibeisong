import test from 'node:test';
import assert from 'node:assert/strict';
import {createAdaptiveQuality,createFurnitureShadowCache} from '../adaptive-quality.mjs';
import {findPlacementSuggestion,createPlacementMarkers} from '../placement-assist.mjs';
import {ACTIVITY_CHOICES,activityChoice} from '../activity-content.mjs';
import {createCompanionStore,validateCompanion,defaultCompanion} from '../companion-state.mjs';
import {Scene,Group,DirectionalLight,Mesh,BoxGeometry,MeshBasicMaterial} from '../vendor/three/three.module.js';

function sample(q,{from=0,to=20000,interval=50,cost=25,active=true}={}){for(let now=from;now<to;now+=interval)q.sample({now,interval,cost,active});}
test('quality waits for sustained load, steps down with cooldown, then restores its original cap',()=>{
 const changes=[],q=createAdaptiveQuality({onChange:s=>changes.push(s)});
 sample(q,{to:4000});assert.equal(q.getState().level,0);
 sample(q,{from:4000,to:7000});assert.equal(q.getState().level,1);
 sample(q,{from:7000,to:12000});assert.equal(q.getState().level,1);
 sample(q,{from:12000});assert.equal(q.getState().level,2);assert.equal(q.getState().shadows,false);
 sample(q,{from:20000,to:55000,interval:16.667,cost:3});assert.equal(q.getState().level,0);assert.equal(q.getState().maxPixelRatio,1.5);assert.equal(changes.length,4);
});
test('background, idle saving and long pause never lower display quality',()=>{
 for(const args of [{active:false},{interval:1000}]){const q=createAdaptiveQuality();sample(q,{...args,to:90000});assert.equal(q.getState().level,0);}
});
test('manual quality remains fixed and mobile 30 FPS is not mistaken for poor performance',()=>{
 const fixed=createAdaptiveQuality({enabled:false});sample(fixed);assert.equal(fixed.getState().level,0);
 const mobile=createAdaptiveQuality({maxFPS:30,pixelRatio:1.25});sample(mobile,{interval:33.334,cost:4,to:60000});assert.equal(mobile.getState().level,0);
});
function placement({validAt=3,throwAt=0}={}){
 const before={furniture:{chair:{position:[0,0,0]}}};let current=structuredClone(before),checks=0;
 const manager={snapshot:()=>structuredClone(current),previewTransform(id,patch){current.furniture[id]=structuredClone(patch);return true;},validate(){checks++;if(checks===throwAt)throw Error('validation failed');return {valid:checks>=validAt};},restore(value){current=structuredClone(value);return true;}};
 return {manager,before,get checks(){return checks;}};
}
test('placement stops after a failed rollback and retains the original validation error',async()=>{
 for(const restoreThrows of [true,false]){
  const f=placement({throwAt:1});let attempts=0;
  f.manager.restore=()=>{attempts++;if(restoreThrows)throw Error('restore failed');return false;};
  await assert.rejects(findPlacementSuggestion({...f,id:'chair',width:8,depth:8}),error=>{
   assert.ok(error instanceof AggregateError);
   assert.match(error.message,/原位置恢复失败/);
   assert.equal(error.errors[0].message,'validation failed');
   assert.equal(error.errors[1].message,restoreThrows?'restore failed':error.message);
   return true;
  });
  assert.equal(attempts,1);
  assert.equal(f.checks,1);
 }
 const f=placement({validAt:1});f.manager.restore=()=>false;
 await assert.rejects(findPlacementSuggestion({...f,id:'chair',width:8,depth:8}),/原位置恢复失败/);
});
test('space suggestion leaves layout unchanged until explicitly committed',async()=>{
 const f=placement();const patch=await findPlacementSuggestion({...f,id:'chair',width:8,depth:8});assert(patch);assert.notDeepEqual(patch.position,[0,0,0]);assert.deepEqual(f.manager.snapshot(),f.before);
});
test('cancelled search restores original before yielding to user interaction',async()=>{
 const f=placement({validAt:999});let cancelled=false,yields=0;
 const patch=await findPlacementSuggestion({...f,id:'chair',width:8,depth:8,cancelled:()=>cancelled,yieldTask:async()=>{yields++;assert.deepEqual(f.manager.snapshot(),f.before);cancelled=true;}});
 assert.equal(patch,null);assert.equal(yields,1);assert.equal(f.checks,8);assert.deepEqual(f.manager.snapshot(),f.before);
});
test('failed candidate validation still rolls back',async()=>{
 const f=placement({throwAt:2});await assert.rejects(findPlacementSuggestion({...f,id:'chair',width:8,depth:8}),/validation failed/);assert.deepEqual(f.manager.snapshot(),f.before);
});
test('unavailable candidate reports no result without moving furniture',async()=>{
 const f=placement({validAt:999});assert.equal(await findPlacementSuggestion({...f,id:'chair',width:8,depth:8,yieldTask:async()=>{}}),null);assert.deepEqual(f.manager.snapshot(),f.before);assert(f.checks<=180);
});
test('temporary placement markers preserve all furniture transforms and release GPU resources',()=>{
 const scene=new Scene(),chair=new Mesh(new BoxGeometry(1,1,1),new MeshBasicMaterial());chair.position.set(1,0,1);scene.add(chair);const markers=createPlacementMarkers(scene,new Map([['chair',chair]]));
 markers.suggest('chair',{position:[2,0,3]});assert.equal(scene.children.length,2);assert.deepEqual(chair.position.toArray(),[1,0,1]);const mark=scene.children[1];let freed=0;mark.geometry.addEventListener('dispose',()=>freed++);mark.material.addEventListener('dispose',()=>freed++);markers.clear();assert.equal(freed,2);assert.equal(scene.children.length,1);markers.dispose();chair.geometry.dispose();chair.material.dispose();
});
test('story and tea choices have distinct content and invalid IDs fall back safely',()=>{
 assert.equal(ACTIVITY_CHOICES.read.length,3);assert.equal(ACTIVITY_CHOICES.tea.length,3);assert.equal(new Set(ACTIVITY_CHOICES.tea.map(x=>x.recipe)).size,3);
 for(const c of ACTIVITY_CHOICES.read)assert.equal(c.pages.length,3);assert.equal(activityChoice('read','invalid').id,'forest');assert.equal(activityChoice('water','x'),null);
});
test('junior style persists through reload and rejects invalid values without changing saves',()=>{
 const data=new Map(),adapter={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)},key='style-companion';const store=createCompanionStore({adapter,key});assert(store.update({ageMode:'junior'}).ok);assert.equal(createCompanionStore({adapter,key}).getState().ageMode,'junior');const before=data.get(key);assert.equal(store.update({ageMode:'unknown'}).ok,false);assert.equal(data.get(key),before);assert.equal(validateCompanion(defaultCompanion()).ageMode,'kindergarten');
});

test('a few good frames cannot conceal sustained intermittent stutter or block recovery',()=>{
  const q=createAdaptiveQuality({maxFPS:30,pixelRatio:1.25});
  let now=0;
  for(let n=0;now<11000;n++){
    const interval=n%3===0?50:100/3;
    now+=interval;q.sample({now,interval,cost:3});
  }
  assert.equal(q.getState().level,1);
  for(let n=0;now<34000;n++){
    const interval=n%120===0?50:100/3;
    now+=interval;q.sample({now,interval,cost:3});
  }
  assert.equal(q.getState().level,0);
});
test('normal frame jitter and isolated pauses do not lower resolution',()=>{
  const q=createAdaptiveQuality({maxFPS:30,pixelRatio:1.25});
  let now=0;
  for(let n=1;now<50000;n++){
    const interval=n%70===0?112:n%2?30:36;
    now+=interval;q.sample({now,interval,cost:2});
  }
  assert.equal(q.getState().level,0);
});

test('a 1x screen actually reduces its drawing buffer before dropping shadows',()=>{
  const q=createAdaptiveQuality({pixelRatio:1.5,devicePixelRatio:1});
  sample(q,{to:6800});
  assert(q.getState().maxPixelRatio<1);
  assert(q.getState().shadows);
  sample(q,{from:6800,to:30000,interval:16.667,cost:2});
  assert.equal(q.getState().maxPixelRatio,1.5);
});

test('automatic shadows follow furniture edits and never leave a moving pet in the map',()=>{
  const scene=new Scene(),sun=new DirectionalLight(),furniture=new Map();
  sun.castShadow=true;scene.add(sun);
  function add(name,owned=true){
    const item=new Group();item.name=name;item.castShadow=true;
    scene.add(item);if(owned)furniture.set(name,item);
    return item;
  }
  const pet=add('pet'),guest=add('visitor',false),sofa=add('sofa');
  const draw=createFurnitureShadowCache(scene,sun,furniture);
  const updates=[];
  const renderer={shadowMap:{enabled:true},render(){
    if(sun.shadow.needsUpdate||sun.shadow.autoUpdate){
      updates.push(scene.children.filter(o=>o.castShadow&&!o.isLight).map(o=>o.name));
      sun.shadow.map={};sun.shadow.needsUpdate=false;
    }
  }};
  const render=(enabled=true)=>draw(renderer,null,enabled);
  render();
  pet.position.x=2;guest.position.z=-2;render();
  assert.deepEqual(updates,[['sofa']]);
  assert(sun.castShadow&&pet.castShadow&&guest.castShadow);
  sofa.position.x+=2;render();render();
  sofa.rotation.y=1;render();
  sofa.scale.x=1.4;render();
  assert.equal(updates.length,4);
  sofa.removeFromParent();furniture.delete('sofa');render();
  assert.deepEqual(updates.at(-1),[]);
  add('desk');render();
  assert.deepEqual(updates.at(-1),['desk']);
  sun.shadow.map=null;render();
  renderer.shadowMap={enabled:true};render();
  assert.equal(updates.length,8);
  render(false);
  assert.deepEqual(updates.at(-1),['pet','visitor','desk']);
  render();render();
  assert.deepEqual(updates.at(-1),['desk']);
  assert.equal(updates.length,10);
  renderer.render=()=>{throw Error('lost')};
  sun.shadow.map=null;
  assert.throws(()=>render(),/lost/);
  assert(pet.castShadow&&guest.castShadow);
});
