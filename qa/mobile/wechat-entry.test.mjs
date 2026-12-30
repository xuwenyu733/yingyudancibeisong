import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const {transformSync}=createRequire(new URL('../../uniapp-English/package.json',import.meta.url))('esbuild');
const raw=readFileSync(new URL('../../uniapp-English/src/utils/wechat-entry.ts',import.meta.url),'utf8');
const code=transformSync(raw,{loader:'ts',format:'cjs',target:'es2022'}).code;

function fixture(){
  const module={exports:{}},timers=new Set(),logins=[],sheets=[];
  const uni={login:opts=>logins.push(opts),requestSubscribeMessage:opts=>sheets.push(opts)};
  new Function('module','uni','setTimeout','clearTimeout',code)(
    module,uni,callback=>{timers.add(callback);return callback},id=>timers.delete(id),
  );
  return {api:module.exports,logins,sheets,uni,expire:()=>[...timers].forEach(f=>f()),timers};
}

test('a late mini-program login or failed provider does not reveal diagnostics or block a new sign-in',async()=>{
  const {api,logins,expire,uni,timers}=fixture();
  const first=api.wechatLoginCode();
  expire();
  await assert.rejects(first,/微信登录暂时未完成/);
  const next=api.wechatLoginCode();
  logins[0].success({code:'late'});
  logins[1].success({code:'current'});
  assert.equal(await next,'current');
  const empty=api.wechatLoginCode();
  logins[2].success({code:' '});
  await assert.rejects(empty,/微信登录暂时未完成/);
  const failed=api.wechatLoginCode();
  logins[3].fail({errMsg:'fixture-provider-diagnostic'});
  await assert.rejects(failed,e=>!e.message.includes('fixture-provider')&&e.message.includes('使用家庭账号'));
  uni.login=()=>{throw Error('fixture-provider-diagnostic')};
  await assert.rejects(api.wechatLoginCode(),/微信登录暂时未完成/);
  assert.equal(timers.size,0);
});

test('only an affirmative reply for this template can confirm a reminder',async()=>{
  const {api,sheets,timers,expire}=fixture();
  for(const [response,expected] of [
    [{sample:'reject'},/未授权/],[{sample:'ban'},/未确认/],[{different:'accept'},/未确认/]
  ]){
    const task=api.wechatSubscription('sample');
    const sheet=sheets.at(-1);
    assert.deepEqual(sheet.tmplIds,['sample']);
    sheet.success(response);
    await assert.rejects(task,expected);
  }
  const timed=api.wechatSubscription('sample');
  const old=sheets.at(-1);
  expire();
  await assert.rejects(timed,/未完成/);
  const current=api.wechatSubscription('sample');
  old.success({sample:'accept'});
  sheets.at(-1).fail({errMsg:'internal-message'});
  await assert.rejects(current,e=>e.message.includes('未完成')&&!e.message.includes('internal-message'));
  const granted=api.wechatSubscription('sample');
  sheets.at(-1).success({sample:'accept'});
  await granted;
  assert.equal(timers.size,0);
});

test('mini-program and server must agree on template, version, enabled state and acceptance',()=>{
  const {api}=fixture();
  const status={mode:'wechat',version:4,accepted:true,enabled:true,templateConfigured:true,subscriptionTemplate:'sample'};
  assert.equal(api.subscriptionIssue('sample',status),'');
  assert.ok(api.confirmedSubscription(status,'sample',3));
  assert.ok(!api.confirmedSubscription(status,'sample',4));
  assert.ok(!api.confirmedSubscription(status,'sample',2));
  for(const stale of [{mode:'mock'},{version:undefined},{templateConfigured:false},{subscriptionTemplate:'other'}]){
    assert.ok(api.subscriptionIssue('sample',{...status,...stale}));
  }
  for(const update of [{enabled:false},{accepted:false}]){
    assert.ok(!api.confirmedSubscription({...status,...update},'sample',3));
  }
});
