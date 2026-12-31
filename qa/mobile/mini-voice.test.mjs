import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createContext, runInContext } from 'node:vm';

const dist = resolve(process.env.QA_MINI_APP_DIST || 'uniapp-English/dist/build/mp-weixin');

// Load the built platform modules and the bundled digest code. Only the
// device's file system, connection and media player are substituted.
function loadPlayer() {
  const wx = {
    env: {USER_DATA_PATH:'wxfile://usr'}, canIUse:()=>false,
    getSystemInfoSync:()=>({language:'zh_CN',platform:'android',SDKVersion:'3.0.0'}),
    getAppBaseInfo:()=>({language:'zh_CN',SDKVersion:'3.0.0'}), getWindowInfo:()=>({}),
    getDeviceInfo:()=>({platform:'android'}),
  };
  const env = createContext({wx, global:{}, setTimeout, clearTimeout, console, ArrayBuffer, Uint8Array,
    App(){}, Page(){}, Component(){}, getApp:()=>({}), getCurrentPages:()=>[], setInterval, clearInterval});
  const modules = {};
  function load(file) {
    const exports = {};
    const code = readFileSync(resolve(dist,file),'utf8');
    const factory = runInContext('(function(require,exports){'+code+'\n})',env,{filename:file});
    factory(name=>{assert(name in modules,name); return modules[name]},exports);
    return exports;
  }
  const vendor = load('common/vendor.js');
  const storage = new Map();
  const requests = [], players = [];
  const api = 'https://school.example/api';
  const controls = {network:'4g', full:false, corrupt:false};
  const mp3 = new Uint8Array(2400).fill(8).buffer;
  const name = 'pronunciation/' + createHash('sha256').update(new Uint8Array(mp3)).digest('hex').slice(0,24) + '.mp3';
  const fs = {
    readFileSync:key=>{controls.reads=(controls.reads||0)+1;return storage.get(key)},
    writeFileSync(key,bytes) { if (controls.full) throw Error('full'); if(!controls.loseFile)storage.set(key,bytes); },
    unlinkSync:key=>storage.delete(key),
    readdirSync:dir=>[...storage.keys()].filter(k=>k.startsWith(dir+'/')).map(k=>k.slice(dir.length+1)),
  };
  vendor.index = {
    getFileSystemManager:()=>fs,
    getNetworkType({success}) { if(controls.silent)return; success({networkType:controls.network}); },
    request(options) {
      requests.push(options.url);
      assert.equal(options.url,api+'/'+name);
      assert.equal(options.responseType,'arraybuffer');
      if(controls.dropReply) {
        controls.lateReply=()=>options.success({statusCode:200,data:mp3});
        return {abort(){controls.aborted=true}};
      }
      const timer = setTimeout(()=>{
        options.success({statusCode:200,data:controls.corrupt ? new ArrayBuffer(2400) : mp3});
        options.complete();
      },5);
      return { abort(){ clearTimeout(timer); options.fail(); options.complete(); } };
    },
    createInnerAudioContext() {
      const player = {onPlay(f){this.started=f}, onError(f){this.failed=f}, onEnded(f){this.ended=f},
        onPause(f){this.paused=f},onStop(f){this.stopped=f},
        currentTime:0,onTimeUpdate(f){this.progress=f},onWaiting(f){this.waiting=f},
        play(){if(!controls.defer)this.started()},stop(){this.stopped?.()},destroy(){this.disposed=true}};
      players.push(player);
      return player;
    },
  };
  modules['../common/vendor.js']=vendor;
  modules['../api/http.js']={BASE_URL:api};
  modules['./mini-voice.js']=load('utils/mini-voice.js');
  modules['../shared/learning-core/browser-audio.js']=load('shared/learning-core/browser-audio.js');
  const player = load('utils/audio.js');
  const word = {audioUrl:name, exampleAudioUrl:name};
  function prepare(manual=false) {
    return new Promise(done => player.prepareWordAudio([word,{audioUrl:'../ignored.mp3'}],
      status=>{ if(status.state!=='loading') done(status.state); },manual));
  }
  return {player,word,storage,requests,players,controls,prepare};
}

test('mini program checks recordings, asks on mobile data and plays the saved bytes offline',async()=>{
  const {storage, requests, player, word, players, controls, prepare} = loadPlayer();
  assert.equal(await prepare(),'manual');
  assert.equal(requests.length,0);
  assert.equal(await prepare(true),'ready');
  assert.equal(requests.length,1);
  assert.equal(storage.size,1);
  controls.network='none';
  assert.equal(await prepare(),'ready');
  let count=0;
  const cancel=player.playWordAudio(word,assert.fail,()=>count++,0.8);
  assert.equal(players[0].src,[...storage.keys()][0]);
  assert.equal(players[0].playbackRate,0.8);
  assert.equal(count,1);
  cancel();
  assert(players[0].disposed);
  storage.set(players[0].src,new ArrayBuffer(2400));
  assert.equal(await prepare(),'offline');
  assert.equal(requests.length,1);
  controls.network='wifi';
  controls.corrupt=true;
  assert.equal(await prepare(),'partial');
  controls.corrupt=false;
  controls.full=true;
  assert.equal(await prepare(),'full');
  controls.full=false;
  assert.equal(await prepare(),'ready');
});

test('buffering after playback starts has a bounded wait, while progress, replay and leaving cancel stale events',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {player,word,players}=loadPlayer();
  let interrupted=0,started=0;
  const start=()=>player.playWordAudio(word,assert.fail,()=>started++,1,undefined,()=>interrupted++);
  start();
  players[0].waiting();
  t.mock.timers.tick(3200);
  players[0].waiting();players[0].progress();
  t.mock.timers.tick(800);
  assert.equal(interrupted,1);
  assert.equal(players[0].disposed,true);
  start();
  players[1].waiting();players[1].currentTime=0.8;players[1].progress();
  t.mock.timers.tick(5000);
  assert.equal(interrupted,1);
  assert.ok(!players[1].disposed);
  players[1].waiting();
  const cancel=start();
  players[1].waiting();players[1].progress();players[1].stopped();
  t.mock.timers.tick(4800);
  players[2].waiting();cancel();
  t.mock.timers.tick(4200);
  assert.deepEqual([started,interrupted,players.length],[3,1,3]);
});

test('OS interruptions stop exactly one player and never auto-start a network fallback',async()=>{
  const {player,word,players,controls,prepare}=loadPlayer();
  assert.equal(await prepare(true),'ready');
  let failed=0,ready=0;
  const start=()=>player.playWordAudio(word,()=>failed++,()=>ready++);
  start();players[0].paused();players[0].stopped();
  assert.deepEqual([ready,failed,players.length],[1,1,1]);
  controls.defer=true;
  start();players[1].stopped();players[1].started();
  assert.deepEqual([ready,failed,players.length],[1,2,2]);
  start();players[2].ended();
  assert.equal(players.length,4);
  assert.equal(players[2].disposed,true);
  players[2].paused();players[3].started();players[3].ended();players[3].paused();
  assert.deepEqual([ready,failed],[2,2]);
  const cancel=start();cancel();players[4].paused();players[4].failed();
  assert.deepEqual([ready,failed,players.length],[2,2,5]);
});

test('a silent download cannot strand the group, play stale bytes or prevent a fresh manual attempt',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {player,word,controls,requests,storage}=loadPlayer();
  controls.network='wifi';controls.dropReply=true;
  const states=[];
  const collect=()=>player.prepareWordAudio([word],s=>states.push(s.state),true);
  collect();
  const tick=async n=>{t.mock.timers.tick(n);await new Promise(resolve=>setImmediate(resolve));};
  await tick(0);
  assert.equal(requests.length,1);
  await tick(7000);
  assert.deepEqual(states,['loading','partial']);
  assert.equal(controls.aborted,true);
  controls.lateReply();
  await tick(0);
  assert.equal(storage.size,0);
  controls.dropReply=false;
  collect();
  await tick(0);
  await tick(8);
  assert.deepEqual(states,['loading','partial','loading','ready']);
  assert.equal(storage.size,1);
});
test('mini program only marks a clip ready after reading the persisted file',async()=>{
  const {controls,storage,prepare}=loadPlayer();
  controls.loseFile=true;
  assert.equal(await prepare(true),'full');
  assert.equal(storage.size,0);
  controls.loseFile=false;
  assert.equal(await prepare(true),'ready');
});

test('mini program cancellation and pruning leave other data intact',async()=>{
  const {storage,player,word,controls,prepare}=loadPlayer();
  controls.network='wifi';
  const states=[];
  const stop=player.prepareWordAudio([word],x=>states.push(x.state));
  await Promise.resolve();
  stop();
  await new Promise(resolve=>setTimeout(resolve,15));
  assert.equal(storage.size,0);
  assert.deepEqual(states,['loading']);
  const dir='wxfile://usr/wq-voice-v1/';
  for(let i=0;i<100;i++) storage.set(dir+String(i).padStart(24,'0')+'.mp3',new ArrayBuffer(1));
  storage.set(dir+'other','untouched');
  assert.equal(await prepare(),'ready');
  assert.equal(storage.get(dir+'other'),'untouched');
  assert.equal(storage.size,101);
});

test('mini program allows retry after a silent network API, without assuming Wi-Fi', {timeout:6500}, async()=>{
  const {controls,requests,prepare}=loadPlayer()
  controls.silent=true
  assert.equal(await prepare(),'manual')
  assert.equal(requests.length,0)
  controls.silent=false
  assert.equal(await prepare(true),'ready')
  assert.equal(requests.length,1)
})

test('mini program checks a full group in batches, leaving the first action responsive',async()=>{
  const {player,controls,requests,storage}=loadPlayer()
  const clips=Array.from({length:40},(_,i)=>{
    const bytes=new Uint8Array(2600).fill(i)
    const id=createHash('sha256').update(bytes).digest('hex').slice(0,24)+'.mp3'
    storage.set('wxfile://usr/wq-voice-v1/'+id,bytes.buffer)
    return {audioUrl:'pronunciation/'+id}
  })
  const ready=new Promise(resolve=>player.prepareWordAudio(clips,status=>{if(status.state!=='loading')resolve(status)}))
  assert.equal(controls.reads||0,0)
  await new Promise(resolve=>setTimeout(resolve,0))
  assert.ok(controls.reads>0 && controls.reads<40)
  const status=await ready
  assert.equal(status.state,'ready')
  assert.equal(status.saved,40)
  assert.equal(requests.length,0)
})

test('mini program rejects old off-site clips and treats an OS pause separately',()=>{
  const {players,word,player}=loadPlayer()
  let unavailable=0,interrupted=0
  for(const audioUrl of ['', 'https://dictionary.example/old-clip.mp3','/static/course-packs/../invalid.mp3']){
    player.playWordAudio({audioUrl,spelling:'fixture'},()=>unavailable++)
  }
  assert.equal(unavailable,3)
  assert.equal(players.length,0)
  player.playWordAudio(word,assert.fail,()=>{},1,()=>{},()=>interrupted++)
  players[0].paused()
  players[0].stopped()
  assert.equal(interrupted,1)
})
