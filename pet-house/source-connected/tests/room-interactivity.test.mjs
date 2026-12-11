import assert from 'node:assert/strict';
import test from 'node:test';
import {setRoomInteractivity} from '../room-interactivity.mjs';

function fixture() {
  const app={inert:false};
  const doc={visibilityState:'visible',documentElement:{dataset:{}},getElementById:()=>app,querySelector:()=>null};
  let paused=false;
  const api={setPresentationPaused:value=>{paused=value;}};
  const set=(source,restricted)=>setRoomInteractivity(doc,api,source,restricted);
  return {app,doc,set,paused:()=>paused};
}

test('a sale started hidden releases input when its response arrives in the foreground',()=>{
  const f=fixture();
  f.doc.visibilityState='hidden';
  f.set('availability',false);
  f.set('economy',true);
  f.doc.visibilityState='visible';
  f.set('availability',false);
  assert.equal(f.app.inert,true,'the transaction still owns a lock');
  f.set('economy',false);
  assert.equal(f.app.inert,false);
  assert.equal(f.paused(),false);
});

test('finishing after hiding the page or opening a life overlay preserves the current blocker',()=>{
  const f=fixture();
  f.set('economy',true);
  f.doc.visibilityState='hidden';
  f.set('availability',false);
  f.set('economy',false);
  assert.equal(f.app.inert,true);
  assert.equal(f.paused(),true);
  f.set('life',true);
  f.doc.visibilityState='visible';
  f.set('availability',false);
  assert.equal(f.app.inert,true);
  f.set('life',false);
  assert.equal(f.app.inert,false);
});

test('the shop alone pauses the scene without disabling its controls',()=>{
  const f=fixture();
  f.doc.querySelector=selector=>selector.includes('room-shop') ? {} : null;
  f.set('economy',true);
  f.set('economy',false);
  assert.equal(f.app.inert,false);
  assert.equal(f.paused(),true);
});
