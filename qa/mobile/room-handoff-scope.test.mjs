import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';

const loadCore = name => readFileSync(new URL('../../packages/learning-core/'+name+'.ts', import.meta.url),'utf8');
const app = new URL('../../uniapp-English/', import.meta.url);
const { transformSync } = createRequire(new URL('package.json', app))('esbuild');
const loadApp = path => readFileSync(new URL('src/' + path, app), 'utf8');
const prior = process.env.QA_ROOM_HANDOFF_BASELINE;
const source = (path, priorName) => prior && priorName ? readFileSync(join(prior, priorName), 'utf8') : loadApp(path);
const contract = loadApp('utils/room-entry-contract.ts');
const roomBridge = source('utils/room-bridge.ts', 'room-bridge.ts');
const roomPage = source('pages/room/index.vue', 'index.vue').match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
const hostCredits = prior ? readFileSync(join(prior, 'host-credits.mjs'), 'utf8')
  : readFileSync(new URL('../../pet-house/source-connected/host-credits.mjs', import.meta.url), 'utf8');
const desktop = new URL('../../frontend-English/src/', import.meta.url);
const loadDesktop = path => readFileSync(new URL(path, desktop), 'utf8');
const partnerPage = loadDesktop('views/PartnerView.vue').match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
const token = family => Buffer.from(JSON.stringify({ sub:family })).toString('base64url') + '.fixture';
const ticket = 'a'.repeat(64);
const eventId = 'study:child-a:pending';

test('the deployed room boot and precache use the new handoff module on the first visit', () => {
  const room = name => readFileSync(new URL('../../pet-house/source-connected/' + name, import.meta.url),'utf8');
  const boot = room('index.html').match(/src="(\.\/bootstrap\.js[^"]+)"/)?.[1]?.replaceAll('&amp;','&');
  const entry = room('bootstrap.js').match(/import\('(\.\/protected-entry\.js[^']+)'\)/)?.[1];
  const bridge = room('protected-entry.js').match(/from '(\.\/host-credits\.mjs[^']+)'/)?.[1];
  for (const reference of [boot,entry,bridge]) {
    assert(reference?.includes('bridge=2'));
    assert(room('sw.js').includes("'" + reference + "'"));
  }
  assert.match(room('sw.js'),/pet-room-v2420-quality-\d+/);
});

test('the packaged webview keeps room styles in the verified presentation template', () => {
  const embedded = name => readFileSync(new URL('hybrid/html/room/' + name,app),'utf8');
  const index = embedded('index.html');
  const presentation = index.match(/<template id="room-presentation">([\s\S]*?)<\/template>/);
  assert(presentation?.[1].includes('room.css'));
  const eager = index.replace(presentation[0],'').match(/<link rel="stylesheet"[^>]*>/g);
  assert.equal(eager?.length,2);
  assert(eager.every(link=>/room-access\.css|host-mobile\.css/.test(link)));
  assert.match(embedded('bootstrap-app.js'),/startProtectedHouse\(\{embedded:true,prepareRoomPage,notifyHost:notifyAppHost\}\)/);
});

function selectNative(script, platform) {
  const enabled = [true];
  return script.split('\n').filter(line => {
    const start = /\/\/\s*#(ifdef|ifndef)\s+(.+?)\s*$/.exec(line);
    if (start) {
      const matched = start[2].split('||').some(name => name.trim() === platform);
      enabled.push(enabled.at(-1) && (start[1] === 'ifdef' ? matched : !matched));
      return false;
    }
    if (/\/\/\s*#endif\s*$/.test(line)) { enabled.pop(); return false; }
    return enabled.at(-1);
  }).join('\n');
}

function component(script, platform, modules, globals, paired = false) {
  const { code } = transformSync(selectNative(script, platform), {
    format:'cjs', loader:'ts', target:'es2022',
    define: {
      'import.meta.env.VITE_PAIRED_LAN':JSON.stringify(paired ? '1' : ''),
      'import.meta.env.VITE_ROOM_URL':JSON.stringify('https://room.qa-wordquest.net/'),
      'import.meta.env.VITE_ROOM_API_BASE':JSON.stringify('https://room.qa-wordquest.net'),
    },
  });
  const module = { exports:{} };
  const require = name => {
    assert(Object.hasOwn(modules,name), 'Unexpected fixture module ' + name);
    return modules[name];
  };
  new Function('module','exports','require',...Object.keys(globals),code)
    (module,module.exports,require,...Object.values(globals));
  return module.exports;
}

function fixture(platform = 'APP-PLUS', connect) {
  const storage = new Map();
  const requests = [];
  const credits = [];
  const evidence = [];
  const exits = [];
  const callbacks = {};
  const uni = {
    getStorageSync: key => storage.get(key) || '',
    setStorageSync: (key,value) => storage.set(key,value),
    removeStorageSync: key => storage.delete(key),
    request: request => requests.push(request),
    switchTab: entry => exits.push(entry),
  };
  const document = { visibilityState:'visible' };
  const globals = { document, uni, getCurrentPages:() => [], setTimeout:() => 1, clearTimeout:() => {} };
  const run = (script, modules = {}) => component(script,platform,modules,globals);
  const storageAdapter = run(loadApp('utils/platform-storage.ts'));
  const session = run(loadCore('learning-session'), {'@client/utils/platform-storage':storageAdapter});
  const courses = run(loadCore('course-samples'));
  const recap = run(loadCore('practice-recap'), {
    './learning-drills': run(loadCore('learning-drills'), {}),
    './spelling-feedback': run(loadCore('spelling-feedback')),
    './sense-review': run(loadCore('sense-review')),
    './course-samples': courses,
  });
  const practice = run(loadCore('practice-storage'), {'./learning-drills': run(loadCore('learning-drills'), {}), '@client/utils/platform-storage':storageAdapter,'./learning-session':session,'./practice-recap':recap,'./course-samples':courses});
  const contracts = run(contract);
  const player = {
    hydrate() {},
    pendingFor: id => id === 'child-a' ? [{ eventId, learned:1, reviewed:0 }] : [],
    clearPending: values => { credits.push(...values); return true; },
  };
  const playerModule = { usePlayerStore:() => player };
  const bridge = component(roomBridge,connect?'H5':platform,{
    '../api/http':{BASE_URL:'https://learning.qa-wordquest.net/api',pairWithoutLeaving:connect},
    './practice-storage':practice,'../stores/player':playerModule,'./room-entry-contract':contracts,
  },{...globals,window:{location:{origin:'https://paired.example.test'}}},!!connect);
  const lifecycle = Object.fromEntries(['onShow','onHide','onLoad','onReady'].map(name =>
    [name, callback => { callbacks[name] = callback; }]));
  const page = run(roomPage + '\nexport { onMessage, roomSrc };',{
    vue: { computed: callback => callback, nextTick:() => Promise.resolve(), onMounted() {}, onUnmounted() {}, ref:value => ({value}) },
    '@dcloudio/uni-app':lifecycle, '../../stores/player':playerModule,
    '../../utils/room-lesson':{
      roomActivity:value => value,
      recordRoomReport:(value,child) => { evidence.push({value,child,activity:undefined}); },
      syncRoomEvidence:async () => {},
    },
    '../../utils/room-bridge':bridge,
    '../../utils/shared-design':component(loadApp('utils/shared-design.ts'),platform,{},{}),
    '../../utils/practice-storage':practice,
    '../../utils/room-entry-contract':contracts,
    '../../utils/safe-area':{ chromePadStyle:()=>({}), hydrateSafeArea() {}, statusBarPx:{ value:0 } },
  });
  function choose(child) { practice.rememberPracticeChild(child); }
  function signIn(family) { session.setLearningToken(family ? token(family) : ''); }
  function reply(child, data = { ticket, childId:child }) {
    const request = requests.shift();
    assert(request);
    request.success({ statusCode:200, data });
  }
  async function show(child) {
    callbacks.onShow();
    reply(child);
    await new Promise(resolve => setImmediate(resolve));
    const url = new URL(page.roomSrc.value, 'https://host.qa-wordquest.net/');
    return url.searchParams.get('roomHostId');
  }
  function send(hostId, event, detail) {
    page.onMessage({ detail:{ data:[{ hostId, event, detail }] } });
  }
  callbacks.onLoad({activity:'garden'});
  signIn('family-a');
  choose('child-a');
  function courseFixture(request = async () => ({ ok:true })) {
    const lessons = run(loadCore('room-lesson'), {
      '@client/utils/platform-storage': storageAdapter,
      '@client/api/http': { request, ApiResponseError:Error },
      './practice-storage': practice, './learning-session': session,
    });
    const shelf = run(loadCore('course-shelf'), {
      '@client/utils/reactivity': {}, '@client/utils/course-packs': {},
      './course-samples':courses, './room-lesson':lessons, './course-preparation':{}, './practice-storage':practice,
    });
    return { lessons, shelf, courses, recap, storage };
  }
  return { bridge, page, document, requests, credits, evidence, exits, callbacks, choose, signIn, reply, show, send, courseFixture };
}

test('a paired phone can reconnect at room entry once, without retrying for another child or after cancel',async()=>{
  for(const mode of ['restored','cancel','changed','repeated','maintenance','closed']){
    let prompts=0;
    let current=true;
    const reconnect=Promise.withResolvers();
    const client=fixture('APP-PLUS',()=>{prompts++;return reconnect.promise});
    const opening=client.bridge.buildAuthenticatedRoomUrl('garden','',()=>current);
    const failure=mode==='restored'?null:assert.rejects(opening);
    const deny=()=>client.requests.shift().success({statusCode:mode==='maintenance'?503:428,data:{}});
    deny();
    if(mode==='closed')current=false;
    if(mode==='changed'){client.choose('child-b');client.choose('child-a')}
    reconnect.resolve(mode!=='cancel');
    await new Promise(done=>setImmediate(done));
    assert.equal(prompts,mode==='maintenance'?0:1);
    if(mode==='restored'){
      assert.equal(client.requests.length,1);
      client.reply('child-a');
      assert.equal((await opening).childId,'child-a');
    }else{
      if(mode==='repeated')deny();
      await failure;
      assert.ok(prompts<=1);
    }
    assert.equal(client.requests.length,0);
  }
});

test('a native room ticket arriving after same-family child A to B to A is stale', async () => {
  const client = fixture();
  const opening = client.bridge.buildAuthenticatedRoomUrl('garden');
  client.choose('child-b');
  client.choose('child-a');
  client.reply('child-a');
  await assert.rejects(opening,/档案刚发生切换/);
});

test('a room ticket from the previous sign-in cannot open after the same bearer signs in again', async () => {
  const client = fixture();
  const opening = client.bridge.buildAuthenticatedRoomUrl('garden');
  client.signIn('family-b');
  client.signIn('family-a');
  client.reply('child-a');
  await assert.rejects(opening,/档案刚发生切换/);
});

test('guardian confirmations from a previous profile cannot resolve into the restored selection', async () => {
  const client = fixture();
  const saving = client.bridge.changeRoomChat({
    username:'qa-parent', password:'placeholder-only', childId:'child-a', visitsEnabled:false,
  });
  client.choose('child-b');
  client.choose('child-a');
  const request = client.requests.shift();
  assert.equal(request.data.childId,'child-a');
  assert.equal(request.url,'https://learning.qa-wordquest.net/api/auth/guardian/room');
  assert.equal(request.header['X-Learning-Child'],'child-a');
  request.success({ statusCode:201, data:{enabled:false, visitsEnabled:false} });
  await assert.rejects(saving,/档案已切换/);
});

test('the current native room handoff excludes the learning bearer and rejects malformed tickets', async () => {
  const client = fixture();
  const bad = client.bridge.buildAuthenticatedRoomUrl('garden');
  client.reply('child-a',{ ticket, childId:'invalid/child' });
  await assert.rejects(bad,/暂时无法核验小屋身份/);
  const opening = client.bridge.buildAuthenticatedRoomUrl('garden');
  assert.equal(client.requests[0].header.Authorization,'Bearer ' + token('family-a'));
  client.reply('child-a');
  const entry = await opening;
  const url = new URL(entry.url, 'https://host.qa-wordquest.net/');
  assert.equal(url.searchParams.get('roomHostId'),entry.hostId);
  assert.match(entry.hostId,/^[a-z0-9]+-[a-z0-9]+$/);
  const privateFields = new URLSearchParams(url.hash.slice(1));
  assert.equal(privateFields.get('roomTicket'),ticket);
  assert.equal(privateFields.get('roomChild'),'child-a');
  assert.equal(url.searchParams.has('pending'),false);
  assert.doesNotMatch(decodeURIComponent(url.search),/child-a|study:|learned|activeSeconds/);
  const apply=new Function('location',hostCredits.replace(/^export /gm,'')+'\nreturn applyPendingCredits;')(url);
  url.hash='';
  const received=[];
  const receipt=await apply({creditLearning:async data=>{received.push(data);return {ok:true}}});
  assert.deepEqual(receipt.eventIds,[eventId]);
  assert.equal(received[0].learned,1);
  assert(!entry.url.includes(token('family-a')));
});

test('native room ignores a delayed old frame exit and rewards even after returning to the same child', async () => {
  const client = fixture();
  const first = await client.show('child-a');
  client.callbacks.onHide();
  client.choose('child-b');
  client.choose('child-a');
  const second = await client.show('child-a');
  client.send(first,'room-access-exit',{});
  client.send(first,'host-credits-applied',{eventIds:[eventId]});
  assert.deepEqual(client.exits,[]);
  assert.deepEqual(client.credits,[]);
  assert.notEqual(first,second);
  client.send(second,'host-credits-applied',{eventIds:[eventId]});
  assert.deepEqual(client.credits,[eventId]);
});

test('a recovery screen is a live WebView, not an exit or a reward acknowledgement', async () => {
  const client = fixture();
  const current = await client.show('child-a');
  const before = client.page.roomSrc.value;
  client.send(current,'room-recovery-shown',{eventIds:[eventId]});
  assert.deepEqual(client.exits,[]);
  assert.deepEqual(client.credits,[]);
  assert.deepEqual(client.evidence,[]);
  assert.equal(client.page.roomSrc.value,before);
  client.send(current,'host-credits-applied',{eventIds:[eventId]});
  assert.deepEqual(client.credits,[eventId]);
});

test('the active WebView cannot write to storage after its authenticated session has been replaced', async () => {
  const client = fixture();
  const current = await client.show('child-a');
  client.signIn('family-b');
  client.signIn('family-a');
  client.send(current,'host-credits-applied',{eventIds:[eventId]});
  client.send(current,'room-lesson-completed',{attemptId:'old-attempt'});
  assert.deepEqual(client.credits,[]);
  assert.deepEqual(client.evidence,[]);
});

test('closing WeChat WebView may still deliver its own last batch while the bound profile remains current', async () => {
  const client = fixture('MP-WEIXIN');
  const current = await client.show('child-a');
  client.callbacks.onHide();
  const results = { attemptId:'final-attempt', activity:'garden' };
  const nextLesson = { attemptId:'second-attempt', activity:'home-lounge' };
  client.page.onMessage({ detail:{ data:[
    { hostId:'other-1', event:'room-lesson-completed',detail:{ attemptId:'stale-attempt' } },
    { hostId:current, event:'room-lesson-completed', detail:results },
    { hostId:current, event:'room-lesson-completed', detail:nextLesson },
    { hostId:current, event:'host-credits-applied', detail:{eventIds:[eventId]} },
  ] } });
  assert.deepEqual(client.evidence,[
    {value:results,child:'child-a',activity:undefined},
    {value:nextLesson,child:'child-a',activity:undefined},
  ],'the initial room destination cannot restrict the next lesson in the same verified WebView');
  assert.deepEqual(client.credits,[eventId]);
});

test('the shipped room sends the same non-authorizing host ID through browser and native messaging', async () => {
  const seen = [];
  const query = '?host=1&roomHostId=abc-8';
  const window = {
    UniAppJSBridge:true,
    parent:{ postMessage:value => seen.push(value) },
    uni:{ postMessage:envelope => seen.push(envelope.data) },
  };
  const load = new Function('window','location','navigator','document',
    hostCredits.replace(/^export /gm,'') + '\nreturn notifyHost;');
  const notify = load(window,{search:query},{userAgent:'App WebView'},{});
  notify('room-access-exit',{});
  assert.deepEqual(seen.map(value => [value.hostId,value.event]),[
    ['abc-8','room-access-exit'], ['abc-8','room-access-exit'],
  ]);
});

function desktopFixture() {
  const storage = new Map();
  const responses = [];
  const lessons = [];
  const globals = {
    localStorage: {
      getItem:key => storage.get(key) ?? null,
      setItem:(key,value) => storage.set(key,value),
      removeItem:key => storage.delete(key),
    },
    window:{ setTimeout:() => 1, clearTimeout() {} },
    fetch:() => new Promise(resolve => responses.push(resolve)),
  };
  const run = (script, modules = {}) => component(script,'H5',modules,globals);
  const storageAdapter = run(loadDesktop('utils/platform-storage.ts'));
  const session = run(loadCore('learning-session'), {'@client/utils/platform-storage':storageAdapter});
  const courses = run(loadCore('course-samples'));
  const recap = run(loadCore('practice-recap'), {
    './learning-drills': run(loadCore('learning-drills'), {}),
    './spelling-feedback': run(loadCore('spelling-feedback')),
    './sense-review': run(loadCore('sense-review')),
    './course-samples': courses,
  });
  const practice = run(loadCore('practice-storage'), {'./learning-drills': run(loadCore('learning-drills'), {}), '@client/utils/platform-storage':storageAdapter,'./learning-session':session,'./practice-recap':recap,'./course-samples':courses});
  const componentExports = '\nexport { openRoom, receive, roomUrl, frame, errorText };';
  const page = run(partnerPage + componentExports, {
    vue:{ computed:callback => ({get value() { return callback(); }}), nextTick:() => Promise.resolve(),
      onMounted() {}, onUnmounted() {}, ref:value => ({value}) },
    'vue-router':{ useRoute:() => ({query:{ activity:'garden' }}), useRouter:() => ({}) },
    '../utils/practice-recap':recap,
    '../utils/practice-storage':practice,
    '../utils/room-lesson':{
      activityLabel:activity => activity, roomActivity:activity => activity, roomTaskCompleted:() => false,
      recordRoomReport:(value,child) => { lessons.push({value,child}); },
      syncRoomEvidence:async () => {},
    },
  });
  session.setLearningToken(token('family-a'));
  practice.rememberPracticeChild('child-a');
  return {
    page, practice, session, lessons,
    reply: body => responses.shift()(Response.json(body)),
  };
}

test('desktop room rejects a malformed response and a delayed success from a restored child selection', async () => {
  const client = desktopFixture();
  const bad = client.page.openRoom();
  client.reply(null);
  await bad;
  assert.match(client.page.errorText.value,/暂时无法进入小屋/);
  const delayed = client.page.openRoom();
  client.practice.rememberPracticeChild('child-b');
  client.practice.rememberPracticeChild('child-a');
  client.reply({ ticket, childId:'child-a' });
  await delayed;
  assert.equal(client.page.roomUrl.value,'');
  assert.match(client.page.errorText.value,/档案刚发生切换/);
});

test('desktop room stops recording from its iframe after the same user signs in again', async () => {
  const client = desktopFixture();
  const opening = client.page.openRoom();
  client.reply({ ticket, childId:'child-a' });
  await opening;
  const frame = {};
  client.page.frame.value = {contentWindow:frame};
  const event = { origin:'https://room.qa-wordquest.net', source:frame,
    data:{protocolVersion:1,type:'event',event:'room-lesson-completed',detail:{attemptId:'first'}} };
  client.page.receive(event);
  client.session.setLearningToken('');
  client.session.setLearningToken(token('family-a'));
  client.page.receive({...event,data:{...event.data,detail:{attemptId:'stale'}}});
  assert.deepEqual(client.lessons,[{value:{attemptId:'first'},child:'child-a'}]);
});

test('H5 photo picker preserves its live frame through hide/show but not navigation', async () => {
  const client=fixture('H5');
  const host=await client.show('child-a');
  const url=client.page.roomSrc.value;
  assert(host && url);
  for (let i=0;i<2;i++) {
    client.document.visibilityState='hidden';
    client.callbacks.onHide();
    assert.equal(client.page.roomSrc.value,url);
    client.document.visibilityState='visible';
    client.callbacks.onShow();
    assert.equal(client.page.roomSrc.value,url);
    assert.equal(client.requests.length,0);
  }
  client.callbacks.onHide();
  assert.equal(client.page.roomSrc.value,'');
  assert.notEqual(await client.show('child-a'),host);
});

test('a picker cannot restore the previous child or family after a switch', async () => {
  for(const kind of ['child','account','switch-back']){
    const client=fixture('H5');
    const host=await client.show('child-a');
    client.document.visibilityState='hidden';
    client.callbacks.onHide();
    if(kind==='account')client.signIn('family-b');
    else client.choose('child-b');
    if(kind==='switch-back')client.choose('child-a');
    client.document.visibilityState='visible';
    client.callbacks.onShow();
    assert.equal(client.page.roomSrc.value,'');
    client.send(host,'host-credits-applied',{eventIds:[eventId]});
    assert.deepEqual(client.credits,[]);
  }
});

test('the browser only retries on online, and native clients retain the device network callback', () => {
  for (const platform of ['H5','APP-PLUS','MP-WEIXIN']) {
    const web = {}, native = [], received = [];
    const entry = component(loadApp('main.ts'), platform, {
      vue: { createSSRApp:() => ({ use() {} }) }, pinia: { createPinia() {} }, './App.vue':{},
      './utils/learning-shell':{ startLearningShell() {} }, './utils/home-section':{},
      './utils/practice-submission':{ syncPendingPractice:reason => received.push('practice:' + reason) },
      './utils/room-lesson':{ syncRoomEvidence:reason => received.push('room:' + reason) },
    }, {
      location:{hash:''}, window:{ addEventListener(event, fn) { web[event] = fn; } },
      uni:{ onNetworkStatusChange(listener) { native.push(listener); } },
    });
    entry.createApp();
    assert.equal(native.length,platform === 'H5' ? 0 : 1, platform);
    assert.deepEqual(Object.keys(web),platform === 'H5' ? ['online'] : [], platform);
    native[0]?.({isConnected:false});
    assert.deepEqual(received,[]);
    native[0]?.({isConnected:true});
    web.online?.();
    assert.deepEqual(received,['practice:reconnect','room:reconnect'],platform);
  }
});

function practiceReconnectFixture({ pending = true, failAgain = false } = {}) {
  const session = { token:'family-a', generation:'original' };
  const first = Promise.withResolvers(), calls = [], saved = [], conflicts = [];
  const draft = { sessionId:'lesson-1', childId:'child-a', activeMilliseconds:7654,
    answers:[{wordId:'word-1',answer:'seed',assisted:true}] };
  const network = { onLine:true };
  const api = component(loadCore('practice-submission'),'H5',{
    './practice-time': component(loadCore('practice-time'),'H5',{},{}),
    '@client/api/http':{ApiResponseError:Error},
    '@client/api':{submitSession:async (...args) => {
      calls.push(structuredClone(args));
      if (calls.length === 1) return first.promise;
      if (failAgain) throw Error('second loss');
      return {correct:1};
    }},
    './learning-session': {
      captureLearningSession:() => ({...session}),
      learningSessionIsCurrent:s => session.token === s.token && session.generation === s.generation,
    },
    './practice-storage':{
      listPendingPractice:() => pending ? [{key:'key',draft}] : [], clearSettledDraft:() => false,
      practiceAccountScope:() => session.token, savePendingResult:(...args) => saved.push(args),
      markPendingSettlementUnconfirmed:(...args) => conflicts.push(args),
    },
  },{navigator:network});
  const submit = () => api.submitPracticeOnce(draft.sessionId,draft.answers,7);
  return { api, submit, session, network, first, calls, saved, conflicts, draft };
}

test('the lesson page and pending queue share one reply after the connection returns early', async () => {
  for (const pending of [true,false]) {
    const c = practiceReconnectFixture({pending});
    const result = c.submit();
    const drain = c.api.syncPendingPractice('reconnect');
    const duplicate = c.api.syncPendingPractice('reconnect');
    assert.equal(c.calls.length,1);
    c.draft.answers[0].answer = 'changed-after-send';
    c.first.reject(Error('late network error'));
    assert.deepEqual(await result,{correct:1});
    assert.equal(await drain,pending);
    assert.equal(await duplicate,pending);
    assert.deepEqual(c.calls,[['lesson-1',[{wordId:'word-1',answer:'seed',assisted:true}],7],c.calls[0]]);
    assert.deepEqual(c.saved,pending ? [['key','lesson-1',{correct:1}]] : []);
  }
});

test('no extra lesson credit after success, logout, refusal, second loss or offline return', async () => {
  for (const kind of ['success','other-family','same-family','conflict','unauthorized','second-loss','offline','no-reconnect']) {
    const c = practiceReconnectFixture({failAgain:kind === 'second-loss'});
    const result = c.submit();
    const drain = c.api.syncPendingPractice(kind === 'no-reconnect' ? undefined : 'reconnect');
    if (kind === 'other-family') c.session.token = 'family-b';
    if (kind === 'same-family') c.session.generation = 'another-login';
    if (kind === 'offline') c.network.onLine = false;
    if (kind === 'success') {
      c.first.resolve({correct:1});
      assert.deepEqual(await result,{correct:1});
    } else {
      const e = Error('first loss');
      if (kind === 'conflict') Object.assign(e,{status:409,serverMessage:'这组练习已用另一份答案提交'});
      if (kind === 'unauthorized') e.status = 401;
      c.first.reject(e);
      await assert.rejects(result,kind === 'second-loss' ? /second loss/ : /first loss/);
    }
    assert.equal(await drain,kind === 'success',kind);
    assert.equal(c.calls.length,kind === 'second-loss' ? 2 : 1,kind);
    assert.equal(c.saved.length,kind === 'success' ? 1 : 0,kind);
    assert.equal(c.conflicts.length,kind === 'conflict' ? 1 : 0,kind);
  }
});

function roomReportPayload(n = 1) {
  return {
    version:1, childId:'child-a', activity:'room-water', startedAt:1500, completedAt:2100,
    attemptId:'9677eac1-7243-410d-86e1-' + String(n).padStart(12,'0'),
    steps:[{ stepId:'water',firstCorrect:true,assisted:false }],
  };
}
const afterQueue = () => new Promise(resolve => setImmediate(resolve));

test('reconnecting before a delayed transport failure retries the same report once', async () => {
  for (const failure of ['network','empty-response','temporary-server-error']) {
    const pending = Promise.withResolvers(), posts = [], messages = [];
    const { lessons } = fixture().courseFixture(async (_url,{data,learningChildId}) => {
      posts.push([data.attemptId,learningChildId]);
      return posts.length === 1 ? pending.promise : {ok:true};
    });
    const item = roomReportPayload();
    lessons.recordRoomReport(item,'child-a',message => messages.push(message));
    await lessons.syncRoomEvidence('reconnect');
    await lessons.syncRoomEvidence('reconnect');
    assert.equal(posts.length,1);
    if (failure === 'empty-response') pending.resolve({});
    else if (failure === 'network') pending.reject(Error('lost response'));
    else pending.reject(Object.assign(Error(),{status:503}));
    await afterQueue();
    assert.deepEqual(posts,[[item.attemptId,'child-a'],[item.attemptId,'child-a']],failure);
    assert.deepEqual(messages,['本机已存，待同步','已同步到周报']);
  }
});

test('a reconnect does not leak to the next POST, a new login or a refused request', async () => {
  for (const mode of ['success','next-record','new-login','refused','offline-again','normal-call']) {
    const first = Promise.withResolvers(), client = fixture(), posts = [], messages = [];
    const { lessons } = client.courseFixture(async (_url,{data}) => {
      posts.push(data.attemptId);
      if (posts.length === 1) return first.promise;
      if (posts.length < 4) throw Error('still offline');
      return {ok:true};
    });
    const item = roomReportPayload(), later = roomReportPayload(2);
    lessons.recordRoomReport(item,'child-a',message => messages.push(message));
    await lessons.syncRoomEvidence(mode === 'normal-call' ? undefined : 'reconnect');
    if (mode === 'new-login') { client.signIn(''); client.signIn('family-a'); client.choose('child-a'); }
    if (mode === 'next-record') lessons.recordRoomEvidence(later,'child-a');
    if (mode === 'success' || mode === 'next-record') first.resolve({ok:true});
    else if (mode === 'refused') first.reject(Object.assign(Error(),{status:401}));
    else first.reject(Error('lost response'));
    await afterQueue();
    const expected = [item.attemptId];
    if (mode === 'next-record') expected.push(later.attemptId);
    if (mode === 'offline-again') expected.push(item.attemptId);
    assert.deepEqual(posts,expected,mode);
    assert.equal(messages.includes('已同步到周报'),mode === 'success' || mode === 'next-record',mode);
  }
});

test('unreadable local task queues cannot be overwritten by a new room receipt',async()=>{
  const {lessons,storage}=fixture().courseFixture(async()=>{throw Error('no connection')});
  const key='wq-context-outbox-v1:family-a';
  for(const unreadable of ['not-json',JSON.stringify({events:[]})]){
    storage.set(key,unreadable);
    const states=[];
    lessons.recordRoomReport(roomReportPayload(),'child-a',state=>states.push(state));
    await afterQueue();
    assert.equal(storage.get(key),unreadable);
    assert.deepEqual(states,['本机已存，待同步']);
    const held=JSON.parse(storage.get('wq-context-retry-v1:family-a'));
    assert.equal(held.length,1);
    assert.equal(held[0].attemptId,roomReportPayload().attemptId);
  }
});

test('rejected task diagnostics keep only status and reason, not identifiers or answers',async()=>{
  const {lessons,storage}=fixture().courseFixture(async()=>{throw Object.assign(new Error('rejected'),{
    status:409,serverMessage:'此小屋任务已经保存了另一份记录',
  })});
  const key='wq-context-rejections-v1:family-a';
  storage.set(key,JSON.stringify([{attemptId:'old',status:400,reason:'invalid-evidence'}]));
  lessons.recordRoomReport(roomReportPayload(),'child-a',()=>{});
  await afterQueue();
  assert.deepEqual(JSON.parse(storage.get(key)),[{status:400,reason:'invalid-evidence'},{status:409,reason:'superseded'}]);
});

test('room report waits for a real receipt and recovers in place without changing the attempt', async () => {
  const posts = [], states = [];
  const { lessons } = fixture().courseFixture(async (_url,{ data }) => {
    posts.push(data.attemptId);
    if (posts.length === 1) throw Error('offline');
    return posts.length === 2 ? {} : { ok:true };
  });
  const payload = roomReportPayload();
  const stop = lessons.recordRoomReport(payload,'child-a',message => states.push(message));
  await afterQueue();
  assert.deepEqual(states,['本机已存，待同步']);
  await lessons.syncRoomEvidence();
  assert.deepEqual(states,['本机已存，待同步']);
  await lessons.syncRoomEvidence();
  assert.deepEqual(states,['本机已存，待同步','已同步到周报']);
  await lessons.syncRoomEvidence();
  assert.deepEqual(posts,Array(3).fill(payload.attemptId));
  stop();
});

test('a reused attempt ID with different evidence never inherits another task confirmation', async () => {
  const pending = Promise.withResolvers(), original = [], changed = [];
  const { lessons } = fixture().courseFixture(() => pending.promise);
  const item = roomReportPayload();
  lessons.recordRoomReport(item,'child-a',text => original.push(text));
  lessons.recordRoomReport({...item,activity:'garden'},'child-a',text => changed.push(text));
  pending.resolve({ok:true});
  await afterQueue();
  assert.deepEqual(original,['本机已存，待同步','已同步到周报']);
  assert.deepEqual(changed,['任务记录未保存']);
  assert.equal(lessons.roomTaskCompleted('garden','child-a'),false);
});

test('only the latest visible task can update a room report while another POST is pending', async () => {
  const first = Promise.withResolvers(), last = Promise.withResolvers();
  const posts = [], states = [];
  const { lessons } = fixture().courseFixture(async (_url,{ data }) => {
    posts.push(data.attemptId);
    return posts.length === 1 ? first.promise : last.promise;
  });
  const a = roomReportPayload(), b = roomReportPayload(2);
  const dispose = lessons.recordRoomReport(a,'child-a',value => states.push(['a',value]));
  dispose();
  lessons.recordRoomReport(b,'child-a',value => states.push(['b',value]));
  first.resolve({ok:true});
  await afterQueue();
  assert.deepEqual(posts,[a.attemptId,b.attemptId]);
  assert.deepEqual(states,[['a','本机已存，待同步'],['b','本机已存，待同步']]);
  last.resolve({ok:true});
  await afterQueue();
  assert.deepEqual(states.at(-1),['b','已同步到周报']);
  assert.equal(states.length,3);
});

test('a changed family, restored profile, or dismissed page never gets the old confirmation', async () => {
  for (const change of ['same-family','same-child','new-family','dismiss']) {
    const client = fixture();
    const receipt = Promise.withResolvers(), states = [];
    const { lessons } = client.courseFixture(() => receipt.promise);
    const dispose = lessons.recordRoomReport(roomReportPayload(),'child-a',message => states.push(message));
    if (change === 'same-family') { client.signIn(''); client.signIn('family-a'); client.choose('child-a'); }
    if (change === 'new-family') { client.signIn('family-b'); client.choose('child-a'); }
    if (change === 'same-child') { client.choose('child-b'); client.choose('child-a'); }
    if (change === 'dismiss') dispose();
    receipt.resolve({ok:true});
    await afterQueue();
    assert.deepEqual(states,['本机已存，待同步'],change);
    dispose();
  }
});

test('invalid payloads, other children and permanent refusals cannot appear as successful syncs', async () => {
  const states = [];
  let posts = 0;
  const { lessons } = fixture().courseFixture(async () => {
    posts++;
    throw Object.assign(Error(),{status:409,serverMessage:'此小屋任务已经保存了另一份记录'});
  });
  const show = message => states.push(message);
  lessons.recordRoomReport({},'child-a',show);
  lessons.recordRoomReport({...roomReportPayload(),childId:'child-b'},'child-b',show);
  lessons.recordRoomReport(roomReportPayload(),'child-a',show);
  await afterQueue();
  assert.equal(posts,1);
  assert.deepEqual(states,['任务记录未保存','任务记录未保存','本机已存，待同步','周报未更新']);
});

test('only the child who opened a course may enter it once, including a switch back and a fresh login', () => {
  const client = fixture('H5');
  const { lessons } = client.courseFixture();
  assert.equal(lessons.queueCourseActivity('room-water','child-b'), false);
  assert.equal(lessons.queueCourseActivity('room-water','child-a'), true);
  assert.equal(lessons.takeCourseActivity(), 'room-water');
  assert.equal(lessons.takeCourseActivity(), undefined);
  for (const change of [
    () => { client.choose('child-b'); client.choose('child-a'); },
    () => { client.signIn(''); client.signIn('family-a'); client.choose('child-a'); },
    () => { client.signIn('family-b'); client.choose('child-a'); },
  ]) {
    assert.equal(lessons.queueCourseActivity('room-water','child-a'), true);
    change();
    assert.equal(lessons.takeCourseActivity(), undefined);
  }
});

test('replaying a room activity changes the right completion tip only for this account, child and lesson', () => {
  const client = fixture();
  const { lessons, recap } = client.courseFixture();
  const record = {version:1, activity:'room-water', childId:'child-a', attemptId:'0ad39100-b3b7-47a5-b908-81a43151816d',
    startedAt:2000,completedAt:3000,steps:[{ stepId:'water',firstCorrect:true,assisted:true }]};
  assert.equal(lessons.recordRoomEvidence(record,'child-a'),true);
  assert.equal(lessons.roomTaskCompleted('room-water','child-a'),true);
  assert.equal(lessons.roomTaskCompleted('garden','child-a'),false);
  client.choose('child-b');
  assert.equal(lessons.roomTaskCompleted('room-water','child-b'),false);
  client.signIn('family-b'); client.choose('child-a');
  assert.equal(lessons.roomTaskCompleted('room-water','child-a'),false);
  client.signIn('family-a'); client.choose('child-a');
  assert.equal(lessons.roomTaskCompleted('room-water','child-a'),true);
  const summary = { result:{correct:3,total:3},roomActivity:'room-water',wrongs:[] };
  assert.match(recap.practiceHighlight(summary,'room-share').tip, /去小屋/);
  assert.match(recap.practiceHighlight(summary,'room-water').tip, /还记得「给小苗浇水」/);
  summary.result.correct=2;
  summary.wrongs.push({spelling:'seed',meaning:'种子',exercise:'read'});
  assert.match(recap.practiceHighlight(summary,'room-water').tip, /seed/);
});

test('shared vocabulary counts once per exact lesson and never unlocks a different or missing word', () => {
  const { courses, shelf } = fixture().courseFixture();
  const manifest = JSON.parse(readFileSync(new URL('../public/course-packs/manifest.json', desktop), 'utf8'));
  const packs = courses.expandCourseSamples(manifest.lessons);
  for (const [id,activity] of Object.entries({
    'balcony-v1':'room-water','garden-to-kitchen-v1':'room-share',
    'plant-notes-v1':'garden-junior','plant-evidence-v1':'garden-junior',
    'garden-v1':'garden','science-v1':'garden-junior',
  })) {
    const pack = packs.find(p => p.id === id);
    const courseWords = pack.words.map(word => ({id:word.id,unitId:pack.unitId,review:false}));
    const task={courseWords,newRemaining:8,reviewRemaining:8};
    assert.equal(shelf.courseOffer(pack,task).action,'开始本课');
    courseWords[0].review=true;
    assert.equal(shelf.courseOffer(pack,task).action,'继续学词');
    for(const word of courseWords) word.review=true;
    const complete=shelf.courseOffer(pack,task);
    assert.equal(complete.activity,activity,id);
    assert.equal(complete.action,'复习本课');
    assert.equal(shelf.courseOffer(pack,{...task,reviewRemaining:0}).blocked,true);
    assert.equal(shelf.courseOffer(pack,{...task,reviewRemaining:0}).activity,activity);
    courseWords[0]=courseWords[1];
    assert.equal(shelf.courseOffer(pack,task).activity,undefined);
    assert.equal(shelf.courseOffer(pack,task).known,pack.words.length-1);
    assert.equal(shelf.courseOffer(pack,null),undefined);
  }
});
