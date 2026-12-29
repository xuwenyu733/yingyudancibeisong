import { createServer } from 'node:http';
import { createHash, randomBytes, X509Certificate } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { certificate,privateAddress } from './certificate.mjs';
import { createGateway } from './gateway.mjs';
import { dashboard } from './pages.mjs';
import { pairing } from './pairing.mjs';
import { bindGateway, identify, proof, matches, stopGateway } from './control.mjs';

const here=dirname(fileURLToPath(import.meta.url));
const QRCode=createRequire(resolve(here,'../../pet-house/backend/package.json'))('qrcode');
const args=process.argv.slice(2);
if (!args[0]) throw Error('请用家庭联调启动入口打开。');
const config=JSON.parse(await readFile(resolve(args[0]),'utf8'));
const {directory,state,ports,openssl}=config;
if (new Set(Object.values(ports)).size!==Object.keys(ports).length ||
    !['desktop','phone','pair','gateway','learning','room'].every(key=>Number.isInteger(ports[key]) && ports[key]>1024 && ports[key]<65536))
  throw Error('请检查本机端口配置。');
const found=Object.entries(networkInterfaces()).flatMap(([name,entries])=>
  (entries||[]).filter(i=>!i.internal && i.family==='IPv4' && privateAddress(i.address)).map(i=>({name,ip:i.address})));
const chosen=found.find(i=>i.ip===args[1]) || found.find(i=>i.name===config.network)
  || found.find(i=>/wi-?fi|wlan|无线/i.test(i.name)) || (found.length===1 && found[0]);
if (!chosen || (args[1] && chosen.ip!==args[1])) throw Error('未找到可用的家庭网络，请先连接家庭 Wi-Fi。');
const {ip}=chosen;
const address='https://'+ip+':'+ports.gateway+'/';
const loop='http://127.0.0.1:'+ports.pair;
const manifest=await readFile(join(directory,'manifest.local.json'),'utf8');
const signature=createHash('sha256').update(manifest).digest('hex');
if (signature!==config.signature) throw Error('联调包与启动记录不匹配，请恢复完整版本。');
const release=JSON.parse(manifest);
if (release.version!=='family-lan/1') throw Error('联调包版本不匹配。');
const existing=await readFile(join(state,'pairing.key')).then(secret=>identify(ports.pair,secret),
  e=>{ if(e.code!=='ENOENT')throw e;return null; });
for (const [file,hash] of Object.entries(release.files)) {
  if (createHash('sha256').update(await readFile(join(directory,file))).digest('hex')!==hash)
    throw Error('联调文件校验失败 '+file);
}
for(const route of ['http://127.0.0.1:'+ports.learning+'/api/ready','http://127.0.0.1:'+ports.room+'/api/v1/status']){
  const response=await fetch(route,{redirect:'error',signal:AbortSignal.timeout(4000)});
  if(!response.ok) throw Error('请先启动学习和小屋服务。');
  const status=await response.json();
  if (route.includes('/v1/') && (!status.roomAccess || !status.localOnly || !status.economy)) throw Error('请使用仅限本机的登录小屋。');
}
// A static pack alone is not enough to identify a running gateway.
const fingerprint=createHash('sha256').update(JSON.stringify({ports,ip,directory:resolve(directory),node:process.version}));
for(const file of ['start.mjs','control.mjs','pairing.mjs','certificate.mjs','pages.mjs','gateway.mjs']){
  fingerprint.update(await readFile(join(here,file)));
}
const gatewayBuild=fingerprint.digest('hex');
if(existing?.build===signature&&existing.gatewayBuild===gatewayBuild&&existing.ip===ip&&existing.gateway===ports.gateway&&
    Number(existing.tlsUntil)>Date.now()+86400000) {
  const probe=await fetch(loop+'/current',{signal:AbortSignal.timeout(2000)}).then(r=>r.json());
  if(probe.ip===ip){
    console.log('连接页已运行',loop);
    if(process.send)await new Promise(done=>process.send({ready:true,ip,existing:true},done));
    process.exit(0);
  }
}
await mkdir(state,{recursive:true,mode:0o700});
const secretPath=join(state,'pairing.key');
try { await writeFile(secretPath,randomBytes(32),{flag:'wx',mode:0o600}); }
catch(e) { if(e.code!=='EEXIST') throw e; }
const secret=await readFile(secretPath);
const pair=pairing(secret,Date.now,join(state,'paired-devices.json'));
const pidNonce=randomBytes(20).toString('hex');
const tls=certificate(state,ip,openssl);
const tlsUntil=Math.min(Date.parse(new X509Certificate(tls.cert).validTo),Date.parse(tls.rootExpires));
const qr=await QRCode.toDataURL(address,{width:496,margin:3,errorCorrectionLevel:'M',color:{dark:'#103F35'}});
const mobile=await createGateway({host:ip,port:ports.gateway,tls,ports,directory,pair});
const local=await createGateway({host:'127.0.0.1',port:ports.gateway,tls,ports,directory,pair});
const portal=createServer((req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  if (req.headers.host!=='127.0.0.1:'+ports.pair || req.headers.origin && req.headers.origin!==loop ||
      (req.headers['sec-fetch-site'] && !['same-origin','none'].includes(req.headers['sec-fetch-site']))) {
    res.writeHead(403).end(); return;
  }
  if(req.method==='POST'&&req.url==='/forget-device'&&req.headers.origin===loop){
    const id=req.headers['x-family-device'];
    if(!/^[a-f0-9]{32}$/.test(id||'')){res.writeHead(400).end();return;}
    try{res.writeHead(pair.forget(id)?200:404).end();}
    catch{res.writeHead(503).end();}
    return;
  }
  if (req.method==='POST' && req.url==='/stop' && matches(proof(secret,'stop',pidNonce),req.headers['x-wq-stop'])) {
    // Release listening handles before acknowledging the handoff. The
    // current HTTP response remains live until its final bytes are sent.
    for (const server of [mobile, local, portal]) server.close();
    res.writeHead(200, {Connection:'close'}).end('ok',()=>process.exit(0)); return;
  }
  if (req.method!=='GET') { res.writeHead(405).end(); return; }
  if (req.url==='/health' || req.url==='/current') {
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(req.url==='/health'
      ? {ip,build:signature,gatewayBuild,tlsUntil,gateway:ports.gateway,pidNonce,proof:proof(secret,'owner',req.headers['x-wq-challenge']||'')} : {ip,devices:pair.list(),...pair.fresh()}));return;
  }
  if(req.url!=='/') {res.writeHead(404).end();return;}
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(
    dashboard({ip,port:ports.gateway,desktop:ports.desktop,mobile:ports.phone,qr,fingerprint:tls.fingerprint,rootExpires:tls.rootExpires,ticket:pair.fresh()}));
});
// Keep the working gateway online while validating replacement assets, API
// health and certificates. stopGateway checks ownership again before stopping.
const mobileBound=!!existing&&(existing.ip!==ip||ports.gateway!==existing.gateway);
const localBound=!!existing&&ports.gateway!==existing.gateway;
// Bind changed addresses before releasing healthy old listeners.
if(mobileBound) await bindGateway(mobile,ports.gateway,ip,false);
if(localBound) await bindGateway(local,ports.gateway,'127.0.0.1',false);
const replacing = !!existing && await stopGateway(config);
for (const [server,port,host] of [[portal,ports.pair,'127.0.0.1'],[local,ports.gateway,'127.0.0.1'],[mobile,ports.gateway,ip]]) {
  if(server===mobile&&mobileBound || server===local&&localBound)continue;
  await bindGateway(server,port,host,replacing);
}
console.log('家庭联调入口已启动',loop,'手机地址',address);
if (process.send) process.send({ready:true,ip,existing:false},()=>process.disconnect());
