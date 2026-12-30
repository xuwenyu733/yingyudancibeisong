import assert from 'node:assert/strict';
import test from 'node:test';
import { appReleaseProblems, clientReleaseProblems } from '../../uniapp-English/scripts/check-app-release.mjs';

const env = {
  VITE_API_BASE: 'https://learning.qa-wordquest.net/study/api',
  VITE_ROOM_API_BASE: 'https://room.qa-wordquest.net/',
};
const manifest = { versionCode:'100',versionName:'1.0.0', appid:'__UNI__A1B2C3D' };

test('release accepts a deliberate learning path and a separate HTTPS room origin', () => {
  assert.deepEqual(appReleaseProblems(env, manifest), []);
});

test('release checks both configured services and the native app ID', () => {
  assert.equal(appReleaseProblems({}, {}).length, 4);
  assert.match(appReleaseProblems(env, { ...manifest, appid:['__UNI__A1B2C3D'] })[0], /DCloud/);
});

for (const [name, address] of [
  ['scheme missing slashes', 'https:learning.qa-wordquest.net/api'],
  ['plain HTTP', 'http://learning.qa-wordquest.net/api'],
  ['empty query string', 'https://learning.qa-wordquest.net/api?'],
  ['empty URL fragment', 'https://learning.qa-wordquest.net/api#'],
  ['Windows backslash', 'https://learning.qa-wordquest.net\\api'],
  ['trailing line break', 'https://learning.qa-wordquest.net/api\n'],
  ['escaped path hierarchy', 'https://learning.qa-wordquest.net/dev/../api'],
  ['host credentials', 'https://name:password@learning.qa-wordquest.net/api'],
  ['short-form loopback address', 'https://127.1/api'],
  ['template hostname', 'https://learning.example.org/api'],
  ['reserved home network domain', 'https://learning.home.arpa/api'],
  ['invalid DNS label', 'https://-learning.qa-wordquest.net/api'],
  ['invalid port', 'https://learning.qa-wordquest.net:0/api'],
]) {
  test('release rejects learning URL with ' + name, () => {
    const errors = appReleaseProblems({ ...env, VITE_API_BASE:address }, manifest);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^VITE_API_BASE/);
  });
}

test('release rejects a room URL that includes a path, including a normalized path', () => {
  for (const value of ['https://room.qa-wordquest.net/shadow/', 'https://room.qa-wordquest.net/shadow/../']) {
    const errors = appReleaseProblems({ ...env, VITE_ROOM_API_BASE:value }, manifest);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^VITE_ROOM_API_BASE/);
  }
});

test('browser releases require explicit HTTPS learning and room entries and no trial helper',()=>{
  for(const target of ['pc','h5']){
    const cloud = {VITE_API_BASE:env.VITE_API_BASE, VITE_ROOM_URL:'https://room.qa-wordquest.net/index.html'};
    assert.deepEqual(clientReleaseProblems(target,cloud),[]);
    assert.equal(clientReleaseProblems(target,{}).length,2);
    for(const value of ['http://127.0.0.1:8987/','https://host.internal/','https://user:pass@room.qa-wordquest.net/','https://room.qa-wordquest.net/?ticket=test']){
      const errors=clientReleaseProblems(target,{...cloud,VITE_ROOM_URL:value});
      assert.equal(errors.length,1);assert(!errors[0].includes(value));
    }
    assert.equal(clientReleaseProblems(target,{...cloud,WQ_LOCAL_VOICE_PORT:'5215'}).length,1);
    assert.equal(clientReleaseProblems(target,{...cloud,VITE_ROOM_API_BASE:'http://localhost'}).length,1);
  }
});

test('mini program release targets its own ID and supported room entry port',()=>{
  const config={...env,VITE_ROOM_URL:'https://room.qa-wordquest.net/'};
  const app={versionCode:'100',versionName:'1.0.0','mp-weixin':{appid:'wxabcdef0123456789'}};
  assert.deepEqual(clientReleaseProblems('mp-weixin',config,app),[]);
  assert.equal(clientReleaseProblems('mp-weixin',config,manifest).length,1);
  for(const key of ['VITE_ROOM_URL','VITE_ROOM_API_BASE']){
    const errors=clientReleaseProblems('mp-weixin',{...config,[key]:'https://room.qa-wordquest.net:8899/'},app);
    assert.equal(errors.length,1);assert(errors[0].includes(key));
  }
  assert.equal(clientReleaseProblems('other',config).length,1);
});

test('native builds need a readable version and monotonic release code',()=>{
  assert.match(appReleaseProblems(env,{...manifest,versionCode:''})[0],/版本/);
  assert.match(appReleaseProblems({...env,WQ_PREVIOUS_VERSION_CODE:'100'},manifest)[0],/上个/);
  assert.deepEqual(appReleaseProblems({...env,WQ_PREVIOUS_VERSION_CODE:'99'},manifest),[]);
});

test('release checks public WeChat settings when present and never echoes private server values',()=>{
  const app={...manifest,'mp-weixin':{appid:'wxabcdef0123456789'}};
  const config={...env,VITE_ROOM_URL:'https://room.qa-wordquest.net/',WECHAT_APPID:app['mp-weixin'].appid,
    WECHAT_SUBSCRIBE_TEMPLATE_ID:'qa-template',VITE_WECHAT_SUBSCRIBE_TEMPLATE_ID:'qa-template'};
  assert.deepEqual(clientReleaseProblems('mp-weixin',config,app),[]);
  for(const edit of [{WECHAT_DEV_LOGIN:'1'},{WECHAT_APPID:'wx0000000000000000'},
    {VITE_WECHAT_SUBSCRIBE_TEMPLATE_ID:'other'},{VITE_WECHAT_SUBSCRIBE_TEMPLATE_ID:' '},
    {VITE_WECHAT_SUBSCRIBE_TEMPLATE_ID:undefined}]){
    assert.ok(clientReleaseProblems('mp-weixin',{...config,...edit},app).length);
  }
  for(const client of ['app','mp-weixin','h5','pc']){
    const changes=clientReleaseProblems(client,{...config,VITE_WECHAT_SECRET:'private-qa-value'},app);
    assert.ok(changes.some(msg=>msg.includes('仅限服务器')));
    assert.ok(!changes.join('').includes('private-qa-value'));
  }
});
