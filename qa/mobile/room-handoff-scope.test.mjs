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

function component(script, platform, modules, globals) {
  const { code } = transformSync(selectNative(script, platform), {
    format:'cjs', loader:'ts', target:'es2022',
    define: {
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

function fixture(platform = 'APP-PLUS') {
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
  const globals = { uni, getCurrentPages:() => [], setTimeout:() => 1, clearTimeout:() => {} };
  const run = (script, modules = {}) => component(script,platform,modules,globals);
  const storageAdapter = run(loadApp('utils/platform-storage.ts'));
  const session = run(loadCore('learning-session'), {'@client/utils/platform-storage':storageAdapter});
  const courses = run(loadCore('course-samples'));
  const recap = run(loadCore('practice-recap'), {
    './learning-drills': run(loadCore('learning-drills'), {}),
    './spelling-feedback': run(loadCore('spelling-feedback')),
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
  const bridge = run(roomBridge,{
    './practice-storage':practice,'../stores/player':playerModule,'./room-entry-contract':contracts,
  });
  const lifecycle = Object.fromEntries(['onShow','onHide','onLoad','onReady'].map(name =>
    [name, callback => { callbacks[name] = callback; }]));
  const page = run(roomPage + '\nexport { onMessage, roomSrc };',{
    vue: { computed: callback => callback, nextTick:() => Promise.resolve(), onMounted() {}, onUnmounted() {}, ref:value => ({value}) },
    '@dcloudio/uni-app':lifecycle, '../../stores/player':playerModule,
    '../../utils/room-lesson':{
      roomActivity:value => value,
      recordRoomEvidence:(value,child,activity) => { evidence.push({value,child,activity}); return true; },
      syncRoomEvidence:async () => {},
    },
    '../../utils/room-bridge':bridge,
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
  return { bridge, page, requests, credits, evidence, exits, callbacks, choose, signIn, reply, show, send };
}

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
  request.success({ statusCode:200, data:{enabled:false, visitsEnabled:false} });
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
  assert.equal(url.hash,'#roomTicket=' + ticket + '&roomChild=child-a');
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
      recordRoomEvidence:(value,child) => { lessons.push({value,child}); return true; },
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
