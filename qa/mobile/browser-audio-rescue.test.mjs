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
  function hear(audioUrl = clip, speed = 1) {
    return new Promise(resolve => playBrowserAudio({spelling:'hello', audioUrl},
      () => resolve(false), () => resolve(true), speed, source));
  }
  return {attempts, output, downloads, contexts, hear};
}

test('a rejected Blob uses the verified offline bytes even when the installed HTTP library is unreachable', async t => {
  const {attempts, output, downloads, contexts, hear} = player(t);
  assert.equal(await hear(clip, 0.8),true);
  assert.equal(await hear(),true);
  assert.deepEqual(output,[0.8,1]);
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
