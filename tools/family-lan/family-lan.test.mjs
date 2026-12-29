import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rmdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { EventEmitter, once } from 'node:events';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { request } from 'node:https';
import { pairing, codeLifetime } from './pairing.mjs';
import { certificate, privateAddress } from './certificate.mjs';
import { createGateway, serviceFor } from './gateway.mjs';
import { bindGateway, identify, proof, stopGateway } from './control.mjs';

const openssl=process.env.WQ_OPENSSL ||
    (process.platform==='win32'?'C:/Program Files/Git/usr/bin/openssl.exe':'openssl');
const loopback='127.0.0.1';
const listen=async (server,port=0)=>{
  server.listen(port,loopback);
  await once(server,'listening');
  return server.address().port;
};
async function close(server) {
  if(!server.listening)return;
  server.closeAllConnections?.();
  await new Promise(ok=>server.close(ok));
}
async function temp(t) {
  const folder=await mkdtemp(join(tmpdir(),'wq-pair-test-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  return folder;
}

test('配对码一次使用，十分钟换码，重启后只有同一台电脑认可原设备',()=>{
  const secret=randomBytes(32);
  let time=1750000000000;
  const pair=pairing(secret,()=>time);
  const first=pair.fresh();
  assert.match(first.code,/^\d{8}$/);
  time+=codeLifetime;
  assert.equal(pair.exchange(first.code,'one').status,403);
  const code=pair.fresh().code;
  const receipt=pair.exchange(code,'one');
  assert.equal(receipt.status,200);
  assert.equal(pair.exchange(code,'other').status,403);
  assert.match(receipt.cookie,/; Path=\/; HttpOnly; SameSite=Strict; Secure; Max-Age=604800$/);
  const req={headers:{cookie:receipt.cookie.split(';')[0]}};
  assert.ok(pairing(secret,()=>time).authorized(req));
  assert.ok(!pairing(randomBytes(32),()=>time).authorized(req));
  assert.ok(!pair.authorized({headers:{cookie:req.headers.cookie.slice(0,-1)+'!'}}));
  time+=604800000;
  assert.ok(!pair.authorized(req));
});

test('移除设备只断开该设备的活动连接，关闭和配对到期都会回收订阅',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let time=1760000000000;
  const pair=pairing(randomBytes(32),()=>time);
  function register(client){
    const result=pair.exchange(pair.fresh().code,client);
    return {headers:{cookie:result.cookie.split(';')[0]}};
  }
  function attach(req){
    const channel=new EventEmitter();
    channel.closed=0;
    channel.destroy=()=>{channel.closed++;channel.emit('close')};
    assert.ok(pair.authorized(req,channel));
    return channel;
  }
  const owner=register('first'),phone=register('second');
  const a=attach(owner),b=attach(owner),closed=attach(owner),other=attach(phone);
  closed.emit('close');
  pair.forget(pair.list()[0].id);
  assert.deepEqual([a.closed,b.closed,closed.closed,other.closed],[1,1,0,0]);
  time+=604800000;
  t.mock.timers.tick(604800000);
  assert.equal(other.closed,1);
  assert.equal(other.listenerCount('close'),0);
  assert.equal(pair.authorized(phone),false);
});

test('清单存储失败的设备必须仍可重试解除，新增配对也不能虚报成功',async t=>{
  const root=await temp(t),file=join(root,'devices.json'),secret=randomBytes(32);
  const pair=pairing(secret,Date.now,file);
  const first=pair.exchange(pair.fresh().code,'phone');
  const req={headers:{cookie:first.cookie.split(';')[0]}};
  const [device]=pair.list();
  await mkdir(file+'.tmp');
  assert.throws(()=>pair.forget(device.id));
  assert.equal(pair.authorized(req),false);
  assert.equal(pair.list()[0]?.pendingRemoval,true);
  const next=pair.fresh().code;
  assert.equal(pair.exchange(next,'other').status,503);
  assert.equal(pair.list().length,1);
  await rmdir(file+'.tmp');
  assert.ok(pair.forget(device.id));
  assert.equal(pairing(secret,Date.now,file).authorized(req),false);
  assert.equal(pair.exchange(next,'other').status,200);
  assert.equal(pair.list().length,1);
});

test('错误配对有重试限制，不影响使用新码的其他手机',()=>{
  let time=1780000000000;
  const pair=pairing(randomBytes(32),()=>time);
  const next=pair.fresh().code;
  for(let i=0;i<6;i++)assert.equal(pair.exchange('00000000','one').status,403);
  assert.equal(pair.exchange(next,'one').status,429);
  assert.equal(pair.exchange(next,'two').status,200);
  time+=60000;
  assert.equal(pair.exchange(pair.fresh().code,'one').status,200);
});

test('只转发需要的学习与小屋操作，管理功能和本机体验始终留在电脑',()=>{
  for(const ip of ['10.2.3.4','192.168.1.3','172.16.2.8','172.31.8.9'])assert.ok(privateAddress(ip));
  for(const ip of ['172.32.0.2','127.0.0.1','0.0.0.0','localhost','::1','192.168.1.333']) assert.ok(!privateAddress(ip));
  for(const path of ['/api/auth/family/login','/api/children/offline-import','/api/study/continuity','/api/auth/devices','/api/reports/weekly'])assert.equal(serviceFor(path),'learning');
  for(const path of ['/api/v1/save','/api/v1/room-access/redeem','/api/v1/social/updates-ticket','/api/v1/social/messages-read','/api/v1/designs/current'])assert.equal(serviceFor(path),'room');
  for(const path of ['/api/auth/browser','/api/auth/room-status','/api/admin','/api/v1/rows','/api/v1/schema','/api//study/today','/api/../children','/api/v1/social/updates','/api/auth/family/bind']) assert.equal(serviceFor(path),undefined);
});

test('不接管其他程序的端口，停止操作需要本机密钥',async t=>{
  const state=await temp(t);
  const key=randomBytes(32);
  await writeFile(join(state,'pairing.key'),key);
  let stopped=false;
  const api=createServer((req,res)=>{
    if(req.url==='/health')return res.end(JSON.stringify({pidNonce:'fixture',proof:proof(key,'owner',req.headers['x-wq-challenge'])}));
    if(req.url==='/stop'&&req.headers['x-wq-stop']===proof(key,'stop','fixture'))stopped=true;
    res.end('ok');
  });
  const port=await listen(api);
  t.after(()=>close(api));
  await assert.rejects(identify(port,randomBytes(32)),/其他应用/);
  assert.equal(stopped,false);
  assert.ok(await stopGateway({ports:{pair:port},state}));
  assert.equal(stopped,true);
});

test('正常启动不会抢占端口，核验过的替换可等待旧进程释放端口',async t=>{
  const previous=createServer(), next=createServer();
  t.after(async()=>{ await close(next); await close(previous); });
  const port=await listen(previous);
  await assert.rejects(bindGateway(next,port,loopback,false), {code:'EADDRINUSE'});
  assert.ok(previous.listening);
  let occupied=false;
  next.once('error',error=>{
    assert.equal(error.code,'EADDRINUSE');
    occupied=true;
    previous.close();
  });
  await bindGateway(next,port,loopback,true);
  assert.ok(occupied);
  assert.equal(next.address().port,port);
  assert.equal(next.listenerCount('error'),0);
});

test('真实 HTTPS 配对、换地址、隔离家庭信息、流式音频与小屋权限',async t=>{
  const state=await temp(t);
  const root=join(state,'mobile');
  await mkdir(join(root,'assets'),{recursive:true});
  await writeFile(join(root,'index.html'),'FAMILY');
  await writeFile(join(root,'assets','sound.mp3'),'01234567');
  const previous=certificate(state,'192.168.0.18',openssl);
  const tls=certificate(state,'192.168.0.19',openssl);
  assert.deepEqual(previous.ca,tls.ca);
  assert.notEqual(previous.fingerprint,tls.fingerprint);
  await assert.rejects(createGateway({host:'0.0.0.0'}),/仅允许/);
  let requests=0, trusted=true, hold;
  const pending=new Promise(resolve=>{hold=resolve});
  const upstream=createServer((req,res)=>{
    requests++;
    if(req.url==='/api/study/today?delay=1'){hold(res);return;}
    if(req.url==='/api/v1/designs/current?roomId=room-2')return res.end(JSON.stringify({ok:true,code:null}));
    if(req.url==='/api/v1/designs/publish'||req.url==='/api/v1/designs/current?roomId=room-1')return res.end(JSON.stringify({ok:true,code:'0089',revision:3,name:'草屋',
      shareUrl:'http://127.0.0.1:5213/partner?design=0089',qrImage:'stale-desktop-qr'}));
    if(req.url==='/api/v1/status')return res.end(JSON.stringify({ok:true,roomAccess:true,localOnly:trusted,life:true,database:'not public',learningWeb:'localhost'}));
    res.setHeader('set-cookie','not-from-the-gateway=1');
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({path:req.url,auth:req.headers.authorization,child:req.headers['x-learning-child'],cookie:req.headers.cookie}));
  });
  const serverPort=await listen(upstream);
  const reserve=createServer();
  const port=await listen(reserve);
  await close(reserve);
  const pair=pairing(randomBytes(32));
  const gateway=await createGateway({host:loopback,port,tls,ports:{learning:serverPort,room:serverPort},pair,directory:root});
  t.after(async()=>{await close(gateway);await close(upstream);});
  await listen(gateway,port);
  const origin='https://'+loopback+':'+port;
  function get(path,{headers={},cookie='',data,method='GET'}={}){
    return new Promise((resolve,reject)=>{
      const q=request({host:loopback,port,path,ca:tls.ca,agent:false,method,
        headers:{cookie,...(data?{'content-type':'application/json'}:{}),...headers}},
      res=>{
        let body='';
        res.setEncoding('utf-8').on('data',chunk=>body+=chunk).on('end',()=>resolve({status:res.statusCode,body,headers:res.headers}));
      });
      q.on('error',reject);
      q.end(data);
    });
  }
  const initial=await get('/');
  assert.match(initial.body,/配对并打开学习页/);
  assert.equal(initial.headers['cache-control'],'no-store');
  assert.equal((await get('/api/study/today')).status,428);
  assert.equal((await get('/assets/sound.mp3')).status,428);
  const code=pair.fresh().code;
  const post={method:'POST',data:JSON.stringify({code})};
  assert.equal((await get('/connect',post)).status,403);
  assert.equal((await get('/connect',{...post,headers:{origin:'https://example.test'}})).status,403);
  const ok=await get('/connect',{...post,headers:{origin}});
  assert.equal(ok.status,200);
  const cookie=ok.headers['set-cookie'][0].split(';')[0];
  assert.equal((await get('/connect',{...post,headers:{origin}})).status,403);
  await assert.rejects(get('/',{cookie,headers:{host:'example.test'}}),{code:'ERR_TLS_CERT_ALTNAME_INVALID'});
  assert.equal((await get('/',{cookie,headers:{host:loopback+':999'}})).status,403);
  assert.equal((await get('/',{cookie})).body,'FAMILY');
  assert.equal((await get('/assets/../index.html',{cookie})).status,404);
  assert.equal((await get('/manifest.local.json',{cookie})).status,404);
  assert.equal((await get('/api/auth/browser',{cookie})).status,404);
  assert.equal((await get('/api/v1/schema',{cookie})).status,404);
  assert.equal((await get('/api/v1/social/enter',{cookie})).status,401);
  assert.equal(requests,0);
  const shared=await get('/api/v1/designs/publish',{
    method:'POST',cookie,headers:{origin,authorization:'Bearer '+'c'.repeat(64)},data:'{}',
  });
  assert.equal(shared.status,200);
  const published=JSON.parse(shared.body);
  assert.equal(published.shareUrl,origin+'/?design=0089');
  assert.match(published.qrImage,/^data:image\/png;base64,/);
  assert.equal(published.revision,3);
  const current=async floor=>JSON.parse((await get('/api/v1/designs/current?roomId=room-'+floor,{cookie,headers:{authorization:'Bearer '+'c'.repeat(64)}})).body);
  assert.deepEqual(await current(1),published);
  assert.deepEqual(await current(2),{ok:true,code:null});
  assert.equal((await get('/?design=0089',{cookie})).body,'FAMILY');
  assert.match((await get('/?design=0089')).body,/一次性配对码/);
  const sound=await get('/assets/sound.mp3',{cookie,headers:{range:'bytes=1-3'}});
  assert.equal(sound.status,206);
  assert.equal(sound.body,'123');
  assert.equal(sound.headers['content-range'],'bytes 1-3/8');
  const study=await get('/api/study/today',{cookie,headers:{authorization:'Bearer fixture','x-learning-child':'childA'}});
  assert.equal(study.status,200);
  assert.deepEqual(JSON.parse(study.body),{path:'/api/study/today',auth:'Bearer fixture',child:'childA'});
  assert.equal(study.headers['set-cookie'],undefined);
  const status=JSON.parse((await get('/api/v1/status',{cookie})).body);
  assert.equal(status.learningWeb,origin);
  assert.equal(status.life,true);
  assert.equal(status.database,undefined);
  trusted=false;
  assert.equal((await get('/api/v1/status',{cookie})).status,503);

  // A phone is removed while its private response is still being prepared.
  const [phone]=pair.list();
  const other=pair.exchange(pair.fresh().code,'test-other').cookie.split(';')[0];
  const slow=get('/api/study/today?delay=1',{cookie}).then(r=>r.body,()=>null);
  const held=await pending;
  assert.ok(pair.forget(phone.id));
  held.end('test child report');
  assert.equal(await slow,null);
  assert.equal((await get('/api/study/today',{cookie})).status,428);
  assert.equal((await get('/api/study/today',{cookie:other})).status,200);
});

test('independent device list and removal survive pairing service restart',async t=>{
  const state=await temp(t),file=join(state,'devices.json'),secret=randomBytes(32);
  const p=pairing(secret,Date.now,file);
  const register=id=>({headers:{cookie:p.exchange(p.fresh().code,id).cookie.split(';')[0]}});
  const a=register('first'),b=register('second');
  assert.equal(p.list().length,2);
  p.forget(p.list()[0].id);
  const second=pairing(secret,Date.now,file);
  assert(!second.authorized(a));assert(second.authorized(b));assert.equal(second.list().length,1);
});
