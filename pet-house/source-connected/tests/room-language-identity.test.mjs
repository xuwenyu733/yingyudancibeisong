import test from 'node:test';
import assert from 'node:assert/strict';
import { connectRoomAccess, ROOM_ENTRY_REOPEN_REQUIRED } from '../room-access.mjs';

const origin = 'http://127.0.0.1:8999';
const sessionKey = 'room-private-session:' + origin;
const identityA = { accountKey: 'learner-one', publicId: 'PET-ONE', name: '孩子一' };
const identityB = { accountKey: 'learner-two', publicId: 'PET-TWO', name: '孩子二' };

function roomClient({ fragment = '', stored = {}, token, childId, identity, paired = false,
  childStatus, redeemStatus, meStatus, failHistory = false, storage = new Map(Object.entries(stored)), gate }) {
  const calls = [];
  const changes = [];
  const doc = new EventTarget();
  const win = new EventTarget();
  Object.assign(doc, {
    defaultView: win, hidden: false, visibilityState: 'visible',
    querySelector(selector) { return paired && selector.includes('wq-family-paired') ? {content:'1'} : null; }, getElementById() { return null; },
  });
  Object.assign(win, {
    crypto: globalThis.crypto,
    setInterval, clearInterval, CustomEvent,
    sessionStorage: {
      getItem: (key) => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
    location: { origin, pathname: '/index.html', search: '?activity=garden', hash: fragment,
      replace(next) { changes.push(next); } },
    history: { replaceState(_state, _title, next) {
      if (failHistory) throw new Error('WebView history restricted');
      changes.push(next);
    } },
  });
  async function fetcher(url, request) {
    const pathname = new URL(url).pathname;
    const body = request.body ? JSON.parse(request.body) : null;
    calls.push({ pathname, body });
    if(gate)await gate(pathname);
    if (pathname.endsWith('/redeem')) {
      if (body.childId && childStatus) return Response.json({ message: '档案校验失败' }, { status: childStatus });
      if (redeemStatus) return Response.json({ message: '凭据核验未完成' }, { status: redeemStatus });
      return Response.json({ accessToken: token, childId, identity });
    }
    if (pathname.endsWith('/me')) return Response.json({ identity }, { status:meStatus || 200 });
    return Response.json({ ok: true });
  }
  return { run: () => connectRoomAccess({ apiBase: origin, doc, fetcher }), calls, changes, storage };
}

test('verified room fragment is removed and the bound child survives only the same room token and identity', async () => {
  const client = roomClient({
    fragment: '#roomTicket=' + '4'.repeat(64) + '&roomChild=child-a&tag=keep',
    token: 'a'.repeat(64), childId: 'child-a', identity: identityA,
  });
  const room = await client.run();
  try {
    assert.equal(room.childId, 'child-a');
    assert.deepEqual(client.calls[0].body, { ticket: '4'.repeat(64), childId: 'child-a' });
    assert.equal(client.changes[0], '/index.html?activity=garden#tag=keep');
    const stored = Object.fromEntries(client.storage);
    const same = await roomClient({ stored, identity: identityA }).run();
    try { assert.equal(same.childId, 'child-a'); } finally { same.dispose(); }
    const changedToken = await roomClient({
      stored: { ...stored, [sessionKey]: 'b'.repeat(64) }, identity: identityA,
    }).run();
    try { assert.equal(changedToken.childId, null); } finally { changedToken.dispose(); }
    const changedIdentity = await roomClient({ stored, identity: identityB }).run();
    try { assert.equal(changedIdentity.childId, null); } finally { changedIdentity.dispose(); }
  } finally { room.dispose(); }
});

test('old room servers and unverified URL child overrides can still enter without emitting a child binding', async () => {
  const old = roomClient({
    fragment: '#roomTicket=' + '4'.repeat(64) + '&roomChild=child-b',
    token: 'b'.repeat(64), identity: identityB, childStatus: 400,
  });
  const room = await old.run();
  try {
    assert.equal(room.identity.accountKey, 'learner-two');
    assert.equal(room.childId, null);
    assert.equal(old.storage.has(sessionKey + ':verified-child'), false);
    assert.equal(old.calls.filter(call => call.pathname.endsWith('/redeem')).length, 2);
    assert.equal(Object.hasOwn(old.calls[1].body, 'childId'), false);
  } finally { room.dispose(); }
});


test('room client never falls back to an unbound ticket on a child mismatch', async () => {
  const client = roomClient({
    fragment: '#roomTicket=' + '4'.repeat(64) + '&roomChild=child-b',
    token: 'b'.repeat(64), identity: identityA, childStatus: 403,
  });
  await assert.rejects(client.run(), /档案校验失败/);
  assert.equal(client.calls.length, 1);
  assert.equal(client.storage.size, 0);
});

test('consumed room ticket strips its key and clears a prior child session before returning to learning', async () => {
  const client = roomClient({
    fragment:'#roomTicket=' + '4'.repeat(64) + '&roomChild=child-a&tag=keep',
    stored:{ [sessionKey]:'a'.repeat(64), [sessionKey + ':verified-child']:'{}' },
    redeemStatus:401,
  });
  await assert.rejects(client.run(), {code:ROOM_ENTRY_REOPEN_REQUIRED});
  assert.equal(client.calls.length, 1);
  assert.equal(client.changes[0], '/index.html?activity=garden#tag=keep');
  assert.equal(client.storage.size, 0);
});

test('temporary ticket service failure preserves the fragment for a deliberate retry', async () => {
  const client = roomClient({
    fragment:'#roomTicket=' + '4'.repeat(64) + '&roomChild=child-a',
    redeemStatus:503,
  });
  await assert.rejects(client.run(), error => error.code !== ROOM_ENTRY_REOPEN_REQUIRED);
  assert.equal(client.calls.length, 1);
  assert.deepEqual(client.changes, []);
});

test('missing device pairing during ticket redemption or identity verification requires a fresh entry', async () => {
  for (const phase of ['redeem','me']) {
    const client = roomClient({
      paired:true,fragment:'#roomTicket='+'4'.repeat(64)+'&roomChild=child-a&tag=keep',
      stored:{[sessionKey]:'b'.repeat(64),[sessionKey+':verified-child']:'{}'},
      token:'a'.repeat(64),identity:identityA,childId:'child-a',[phase+'Status']:428,
    });
    await assert.rejects(client.run(), {code:ROOM_ENTRY_REOPEN_REQUIRED,pairingRequired:true,message:/配对码/});
    assert.equal(client.calls.length,phase==='redeem'?1:2);
    assert.deepEqual(client.changes,['/index.html?activity=garden#tag=keep']);
    assert.equal(client.storage.size,0);
  }
  const standalone = roomClient({fragment:'#roomTicket='+'4'.repeat(64),redeemStatus:428});
  await assert.rejects(standalone.run(),error=>error.code!==ROOM_ENTRY_REOPEN_REQUIRED);
  assert.deepEqual(standalone.changes,[]);
});

test('WebView history fallback strips the room ticket and keeps an unrelated fragment', async () => {
  const client = roomClient({
    fragment:'#roomTicket=' + '4'.repeat(64) + '&roomChild=child-a&tag=keep',
    failHistory:true, token:'a'.repeat(64), identity:identityA, childId:'child-a',
  });
  const room = await client.run();
  try { assert.deepEqual(client.changes, ['#tag=keep']); } finally { room.dispose(); }
});

test('transient room identity service failure keeps the newly redeemed session for retry', async () => {
  const client = roomClient({
    fragment:'#roomTicket=' + '4'.repeat(64) + '&roomChild=child-a',
    token:'a'.repeat(64), identity:identityA, childId:'child-a', meStatus:503,
  });
  await assert.rejects(client.run(), error => error.code !== ROOM_ENTRY_REOPEN_REQUIRED);
  assert.equal(client.storage.get(sessionKey), 'a'.repeat(64));
  assert.equal(JSON.parse(client.storage.get(sessionKey + ':verified-child')).childId, 'child-a');
  assert.deepEqual(client.changes, ['/index.html?activity=garden']);
});

test('expired persisted room session cannot be retried under the remembered child identity', async () => {
  const client = roomClient({
    stored:{ [sessionKey]:'a'.repeat(64), [sessionKey + ':verified-child']:'{}' },
    meStatus:401,
  });
  await assert.rejects(client.run(), {code:ROOM_ENTRY_REOPEN_REQUIRED});
  assert.equal(client.storage.size, 0);
});

// In one tab two WebViews can share sessionStorage while the first one is
// unloading. A delayed response must not replace or delete the newer login.
for(const [phase,status] of [['redeem',200],['redeem',401],['me',401],['me',200]]) {
  test('a previous '+phase+' response ('+status+') cannot displace a newer room login',async t=>{
    const storage=new Map();
    const waiting=Promise.withResolvers(), release=Promise.withResolvers();
    const make=(id,token,identity,gate)=>roomClient({
      fragment:'#roomTicket='+token.repeat(64)+'&roomChild='+id, token:token.repeat(64),
      identity, childId:id, storage, gate,
      ...(gate?{[phase+'Status']:status===200?undefined:status}:{}),
    });
    const original=make('child-a','a',identityA,async path=>{
      if(path.endsWith('/'+phase)){waiting.resolve();await release.promise;}
    });
    const opening=original.run();
    t.after(()=>opening.then(access=>access.dispose(),()=>{}));
    await waiting.promise;
    const current=make('child-b','b',identityB);
    const access=await current.run();
    t.after(()=>access.dispose());
    release.resolve();
    await opening.catch(()=>undefined);
    assert.equal(storage.get(sessionKey),'b'.repeat(64));
    assert.equal(JSON.parse(storage.get(sessionKey+':verified-child')).childId,'child-b');
    await assert.rejects(opening,{code:ROOM_ENTRY_REOPEN_REQUIRED});
    assert.equal(access.allowed,true);
  });
}

test('a disposed room rejects new mutations but allows the final keepalive save',async()=>{
  const client=roomClient({fragment:'#roomTicket='+'1'.repeat(64)+'&roomChild=child-a',
    token:'a'.repeat(64),childId:'child-a',identity:identityA});
  const room=await client.run();
  room.dispose();
  const count=client.calls.length;
  await assert.rejects(room.fetcher('/api/v1/life/action',{method:'POST'}),{code:ROOM_ENTRY_REOPEN_REQUIRED});
  assert.equal(client.calls.length,count);
  await room.fetcher('/api/v1/save',{method:'PUT',keepalive:true});
  assert.equal(client.calls.length,count+1);
});
