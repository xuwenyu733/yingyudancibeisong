import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { playBrowserAudio, prepareBrowserAudio, stopBrowserAudio } from '../../packages/learning-core/browser-audio.ts';

const source = 'http://127.0.0.1:3062/api';
const data = Buffer.alloc(2432, 81);
const key = createHash('sha256').update(data).digest('hex').slice(0, 24);
const name = 'pronunciation/' + key + '.mp3';
const clip = source + '/' + name;
const local = 'http://127.0.0.1:5215/voice/' + key + '.mp3';
const response = (bytes = data) => new Response(bytes, {
  headers: { 'content-type': 'audio/mpeg', 'content-length': String(bytes.length) },
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function player(t) {
  const before = { window: globalThis.window, Audio: globalThis.Audio,
    SpeechSynthesisUtterance: globalThis.SpeechSynthesisUtterance };
  t.after(() => {
    stopBrowserAudio();
    for (const [key,value] of Object.entries(before)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
  const attempts = [], output = [], downloads = [], contexts = [];
  globalThis.window = {
    location: new URL('http://127.0.0.1:5214/'),
    navigator: {onLine: false}, crypto: webcrypto, AbortController, setTimeout, clearTimeout,
    document: {querySelector: () => ({content:'5215'})},
    caches: {match: async () => response()},
    fetch: async url => { downloads.push(url); return response(); },
    AudioContext: class {
      constructor() { contexts.push(this); this.state = 'running'; }
      async resume() {}
      async close() { this.state = 'closed'; }
      async decodeAudioData(bytes) {
        if (!Buffer.from(bytes).equals(data)) throw Error('wrong recording');
        return {duration:0.8};
      }
      createBufferSource() {
        return {playbackRate:{value:1},connect(){},start(){output.push(this.playbackRate.value);}};
      }
    },
  };
  globalThis.Audio = class {
    constructor(url) { attempts.push(url); }
    play() { return Promise.reject(new DOMException('No player', 'NotSupportedError')); }
    pause() {}
  };
  const notices=[];
  function hear(audioUrl = clip, speed = 1) {
    return new Promise(resolve => playBrowserAudio({spelling:'hello', audioUrl},
      () => resolve(false), () => resolve(true), speed, source,()=>notices.push('normal')));
  }
  return {attempts, output, downloads, contexts, hear, notices};
}

test('a rejected Blob uses the verified offline bytes even when the installed HTTP library is unreachable', async t => {
  const {attempts, output, downloads, contexts, hear, notices} = player(t);
  assert.equal(await hear(clip, 0.8),true);
  assert.equal(await hear(),true);
  assert.deepEqual(output,[1,1]);
  assert.deepEqual(notices,['normal']);
  assert.ok(attempts.length === 2 && attempts.every(path=>path.startsWith('blob:')));
  assert.deepEqual(downloads,[]);
  stopBrowserAudio();
  assert.ok(contexts.every(context=>context.state === 'closed'));
});

test('pause before start and a later rejection trigger one recovery, never two players', async t => {
  const {output,hear} = player(t);
  globalThis.Audio = class {
    pause() {}
    play() {
      this.paused = true;
      this.onpause();
      return Promise.reject(new Error('interrupted'));
    }
  };
  assert.equal(await hear(),true);
  await sleep(10);
  assert.deepEqual(output,[1]);
});

test('a cold cache recovers the full clip with no credentials, never an arbitrary URL or damaged audio', async t => {
  const {output,hear} = player(t);
  window.navigator.onLine = true;
  window.caches.match = async () => undefined;
  window.location = new URL('https://class.example/');
  const calls = [];
  window.fetch = async (url, opts) => {
    calls.push([url,opts.credentials,opts.redirect,opts.referrerPolicy]);
    return response();
  };
  assert.equal(await hear(),true);
  assert.equal(await hear('https://other.example/' + name),false);
  assert.deepEqual(calls,[[clip,'omit','error','no-referrer']]);
  window.fetch = async () => response(Buffer.alloc(data.length, 71));
  assert.equal(await hear(),false);
  assert.deepEqual(output,[1]);
});

test('stop during a full-clip retry aborts the request and late bytes cannot play', async t => {
  const {output} = player(t);
  window.navigator.onLine = true;
  window.caches.match = async () => undefined;
  let resolve, signal, enter;
  const seen = new Promise(r => {enter = r;});
  window.fetch = (_, opts) => new Promise(r => {resolve = r; signal = opts.signal; enter();});
  const events = [];
  const cancel = playBrowserAudio({spelling:'hello',audioUrl:clip},()=>events.push('failed'),()=>events.push('played'),1,source);
  await seen;
  cancel();
  assert.ok(signal.aborted);
  resolve(response());
  await sleep(20);
  assert.deepEqual(events,[]);
  assert.deepEqual(output,[]);
});

test('a missing school response can be prepared from the installed library after digest verification', async t => {
  player(t);
  window.navigator.onLine = true;
  const store = new Map(), paths = [];
  window.caches.open = async () => ({
    keys: async () => [], match: async key => store.get(key)?.clone(), put: async (key,res) => store.set(key,res),
  });
  window.fetch = async url => {
    paths.push(url);
    return url === local ? response() : new Response('',{status:503});
  };
  const last = await new Promise(resolve => {
    prepareBrowserAudio([{audioUrl:name}],source,state=>{ if(state.state !== 'loading') resolve(state); });
  });
  assert.deepEqual(paths,[clip,local]);
  assert.deepEqual(last,{saved:1,total:1,state:'ready'});
  assert.ok(store.has(clip));
});

test('a paused local voice reports interruption once and never stops a replacement utterance',async t=>{
  player(t);
  const engine=new EventTarget(), voices=[], events=[];
  globalThis.SpeechSynthesisUtterance=window.SpeechSynthesisUtterance=class {};
  window.speechSynthesis=engine;
  engine.getVoices=()=>[{lang:'en',localService:true}];
  engine.speak=voice=>{voices.push(voice);voice.onstart()};
  engine.cancel=()=>{};
  const start=()=>playBrowserAudio({spelling:'seed',audioUrl:'/none.mp3'},
    ()=>events.push('failed'),()=>events.push('ready'),1,source,undefined,()=>events.push('interrupted'));
  start();await sleep(20);
  voices[0].onpause();
  voices[0].onerror();
  assert.deepEqual(events,['ready','interrupted']);
  start();await sleep(20);
  voices[0].onpause();voices[1].onend();voices[1].onpause();
  assert.deepEqual(events,['ready','interrupted','ready']);
});

test('delayed local English voices wait for the list, respect cancellation and never use an online voice', async t => {
  const {hear} = player(t);
  const engine = new EventTarget(), spoken = [];
  globalThis.SpeechSynthesisUtterance = window.SpeechSynthesisUtterance = class {constructor(text){this.text = text;}};
  window.speechSynthesis = engine;
  engine.getVoices = () => [];
  engine.speak = s => {spoken.push([s.text,s.voice.lang,s.voice.localService]);s.onstart();};
  engine.cancel = () => {};
  const off = playBrowserAudio({spelling:'stale',audioUrl:'/none.mp3'},()=>assert.fail('late failure'),()=>assert.fail('late voice'));
  await sleep(5);
  off();
  const result = hear('/none.mp3');
  await sleep(5);
  engine.getVoices = () => [{lang:'en-US',localService:false},{lang:'en_GB',localService:true}];
  engine.dispatchEvent(new Event('voiceschanged'));
  assert.equal(await result,true);
  assert.deepEqual(spoken,[['hello','en_GB',true]]);
});

// A real clip may arrive over HTTP/2 or a streaming proxy with no Content-Length.
// Invalid clips must remain unavailable, including when presented by a cache.
function prepareOne() {
  return new Promise(resolve => {
    prepareBrowserAudio([{ audioUrl: name }], source, state => {
      if (state.state !== 'loading') resolve(state);
    });
  });
}

function fakeClips(t) {
  const entries = new Map();
  const db = {
    close() {},
    transaction() {
      const tx = { objectStore: () => ({
        get(id) { return { result: entries.get(id)?.slice(0) }; },
        put(bytes, id) { entries.set(id, bytes.slice(0)); },
        getAllKeys() { return { result: [...entries.keys()] }; },
      }) };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    },
  };
  window.indexedDB = { open() {
    const op = { result: db };
    queueMicrotask(() => op.onsuccess());
    return op;
  } };
  t.after(() => db.onclose?.());
  return entries;
}

test('complete streamed recordings are verified, partial ranges and oversized bodies stay out', async t => {
  player(t);
  window.navigator.onLine = true;
  window.location = new URL('https://school.example/');
  const store = new Map();
  window.caches.open = async () => ({
    keys: async () => [], match: async key => store.get(key)?.clone(), put: async (key,res) => store.set(key,res),
  });
  const headers = { 'content-type':'audio/mpeg' };
  const cases = [
    () => new Response(data, { status:206, headers }),
    () => new Response(data, { headers:{ ...headers, 'content-range':'bytes 0-2431/5000', 'content-length':String(data.length) } }),
    () => new Response(data, { headers:{ ...headers, 'content-length':'2100' } }),
    () => new Response(Buffer.alloc(2432, 98), { headers }),
    () => new Response(data, { headers:{ 'content-type':'text/html' } }),
  ];
  for (const build of cases) {
    window.fetch = async () => build();
    assert.equal((await prepareOne()).saved, 0);
    assert.equal(store.size, 0);
  }
  let cancelled = false;
  window.fetch = async () => new Response(new ReadableStream({
    start(stream) { stream.enqueue(new Uint8Array(64001)); },
    cancel() { cancelled = true; },
  }), { headers });
  assert.equal((await prepareOne()).saved, 0);
  assert.equal(store.size, 0);
  assert.equal(cancelled,true);
  window.fetch = async () => new Response(new ReadableStream({
    start(stream) { stream.enqueue(data.subarray(0, 128)); stream.enqueue(data.subarray(128)); stream.close(); },
  }), { headers });
  assert.deepEqual(await prepareOne(), { total:1, saved:1, state:'ready' });
  assert.ok(store.has(clip));
  assert.deepEqual(Buffer.from(await store.get(clip).arrayBuffer()), data);
});

for (const failure of ['open', 'put', 'denied']) {
  test('verified recordings still work offline when CacheStorage fails at ' + failure, async t => {
    const { hear, downloads, output, notices } = player(t);
    window.navigator.onLine = true;
    const entries = fakeClips(t);
    window.caches = {
      match: async () => undefined,
      open: async () => {
        if (failure === 'open') throw new DOMException('Blocked', 'SecurityError');
        return { match:async () => undefined, keys:async () => [],
          put:async () => { throw new DOMException('Over quota', 'QuotaExceededError'); } };
      },
    };
    if (failure === 'denied') Object.defineProperty(window, 'caches', {
      get() { throw new DOMException('Blocked', 'SecurityError'); },
    });
    assert.deepEqual(await prepareOne(), { total:1, saved:1, state:'ready' });
    assert.equal(entries.size, 1);
    window.navigator.onLine = false;
    assert.equal(await hear(clip, 0.8), true);
    assert.deepEqual(downloads, [clip]);
    assert.deepEqual(output, [1]);
    assert.deepEqual(notices,['normal']);
  });
}

test('blocked storage finishes with a clear outcome and a later attempt can open the database', {timeout:4000}, async t => {
  player(t);
  window.navigator.onLine = true;
  window.caches = undefined;
  window.indexedDB = { open() {
    const op = {};
    queueMicrotask(() => op.onblocked?.());
    return op;
  } };
  assert.deepEqual(await prepareOne(), { total:1, saved:0, state:'unsupported' });
  const entries = fakeClips(t);
  assert.deepEqual(await prepareOne(), { total:1, saved:1, state:'ready' });
  assert.equal(entries.size,1);
});

test('a later local English voice replaces an initially Chinese-only voice list',async t=>{
 const {hear}=player(t);
 const engine=new EventTarget(),heard=[];
 window.navigator.onLine=true;
 window.speechSynthesis=engine;
 window.SpeechSynthesisUtterance=globalThis.SpeechSynthesisUtterance=class {constructor(text){this.text=text}};
 engine.getVoices=()=>[{lang:'zh-CN',localService:true}];
 engine.speak=s=>{heard.push(s.lang);s.onstart()};
 engine.cancel=()=>{};
 const answer=hear('/none.mp3');
 await sleep(35);engine.dispatchEvent(new Event('voiceschanged'));
 await sleep(30);engine.getVoices=()=>[{lang:'en',localService:true}];engine.dispatchEvent(new Event('voiceschanged'));
 assert.equal(await answer,true);assert.deepEqual(heard,['en']);
});
test('a stopped recording, a stall and a user interruption are distinguishable',async t=>{
 player(t);const events=[];const timers=new Map();let serial=0,a;
 window.setTimeout=(fn,n)=>{timers.set(++serial,{fn,n});return serial};
 window.clearTimeout=id=>timers.delete(id);
 globalThis.Audio=class{constructor(){a=this;this.currentTime=.01}play(){return Promise.resolve()}pause(){}}
 function go(){return playBrowserAudio({spelling:'test',audioUrl:'/test.mp3'},()=>events.push('failed'),()=>events.push('ready'),1,source,undefined,()=>events.push('interrupted'))}
 go();await Promise.resolve();a.paused=true;a.onpause();assert.deepEqual(events,['ready','interrupted']);
 go();await Promise.resolve();a.onwaiting();
 const wait=[...timers.values()].find(item=>item.n===4000);assert.ok(wait);
 wait.fn();assert.deepEqual(events,['ready','interrupted','ready','failed']);
 const stop=go();await Promise.resolve();a.onstalled();stop();
 assert.equal(timers.size,0);
});
test('unchanged playback events keep the original stall deadline until audio really advances', async t=>{
  player(t);
  const timers=new Map(),events=[];
  let serial=0, audio;
  window.setTimeout=(fn,delay)=>{timers.set(++serial,{fn,delay});return serial};
  window.clearTimeout=id=>timers.delete(id);
  globalThis.Audio=class {
    constructor(){audio=this;this.currentTime=0.02}
    play(){return Promise.resolve()}
    pause(){}
  };
  const start=()=>playBrowserAudio({spelling:'hello',audioUrl:'/test.mp3'},
    ()=>events.push('failed'),()=>events.push('started'),1,source);
  start();await Promise.resolve();
  audio.onwaiting();
  const deadline=serial;
  audio.ontimeupdate();audio.onplaying();audio.onstalled();
  assert.equal(serial,deadline);
  assert.equal(timers.get(deadline)?.delay,4000);
  timers.get(deadline).fn();
  assert.deepEqual(events,['started','failed']);
  const cancel=start();await Promise.resolve();
  audio.onwaiting();audio.currentTime=0.2;audio.ontimeupdate();
  assert.equal(timers.size,0);
  audio.onstalled();cancel();
  assert.equal(timers.size,0);
  assert.deepEqual(events,['started','failed','started']);
});
test('two overlapping preparations share one download and report the unbundled word',async t=>{
 player(t);window.navigator.onLine=true;let fetches=0;let stored;
 window.fetch=async()=>{fetches++;await sleep(40);return response()};
 window.caches={open:async()=>({keys:async()=>[],match:async()=>stored?.clone(),put:async(k,r)=>{stored=r}})};
 const run=()=>new Promise(resolve=>prepareBrowserAudio([{audioUrl:name},{audioUrl:''}],source,s=>{if(s.state!=='loading')resolve(s)}));
 const [a,b]=await Promise.all([run(),run()]);
 assert.equal(fetches,1);
 for(const s of [a,b])assert.deepEqual([s.state,s.saved,s.total,s.unbundled],['partial',1,2,1]);
});
test('manual retry can retire only stale app recordings to recover available space',async t=>{
 player(t);window.navigator.onLine=true;const old={url:source+'/pronunciation/'+ '0'.repeat(24)+'.mp3'};
 let stale=true,stored;
 window.caches={open:async()=>({
  keys:async()=>stale?[old]:[],match:async()=>stored?.clone(),
  delete:async r=>{assert.equal(r,old);stale=false;return true},
  put:async(k,r)=>{if(stale)throw new DOMException('fixture','QuotaExceededError');stored=r}
 })};
 const ready=await new Promise(resolve=>prepareBrowserAudio([{audioUrl:name}],source,s=>{if(s.state!=='loading')resolve(s)},true));
 assert.equal(ready.state,'ready');assert.equal(stale,false)
});
test('a stalled pair cannot block the rest of the audio queue',async t=>{
 player(t);window.navigator.onLine=true;window.document=undefined;
 const wait=['1','2'].map(c=>'pronunciation/'+c.repeat(24)+'.mp3');
 const requests=[];let stored;
 window.caches={open:async()=>({keys:async()=>[],match:async k=>k===clip?stored?.clone():undefined,put:async(k,r)=>{stored=r}})};
 window.fetch=async(url,{signal})=>{requests.push(url);if(url===clip)return response();return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted'))))};
 const value=await new Promise(resolve=>prepareBrowserAudio([...wait,name].map(audioUrl=>({audioUrl})),source,s=>{if(s.state!=='loading')resolve(s)}));
 assert.equal(requests.length,3);assert.equal(value.saved,1);assert.deepEqual(value.missing,wait)
});
