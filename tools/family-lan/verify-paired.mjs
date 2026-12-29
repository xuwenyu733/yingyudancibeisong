// Run with an independent output from stage.mjs. Only loopback hosts and
// temporary synthetic pairings are used. This does not contact a household.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {chromium} from 'playwright';
import {pairing} from './pairing.mjs';
import {certificate} from './certificate.mjs';
import {createGateway} from './gateway.mjs';
const output=resolve(process.argv[2]||'.'), host='127.0.0.1';
const manifest=JSON.parse(await readFile(join(output,'manifest.local.json'),'utf8'));
assert.equal(manifest.version,'family-lan/1');
assert.match(await readFile(join(output,'index.html'),'utf8'),/wq-family-paired/);
const state=await mkdtemp(join(tmpdir(),'family-smoke-'));
const pending=[];
const listen=async(server,port=0)=>{
  server.listen(port,host);
  await once(server,'listening');
  pending.push(server);
  return server.address().port;
};
let browser;
try{
  const service=createServer((req,res)=>{
    res.writeHead(503,{'Content-Type':'application/json'});
    res.end(JSON.stringify({message:'模拟学习服务，请勿使用家庭账号。'}));
  });
  const api=await listen(service);
  const probe=createServer();
  const port=await listen(probe);
  await new Promise(ok=>probe.close(ok));
  const pair=pairing(randomBytes(32),Date.now,join(state,'test-devices.json'));
  const openssl=process.env.WQ_OPENSSL||(process.platform==='win32'?'C:/Program Files/Git/usr/bin/openssl.exe':'openssl');
  const tls=certificate(state,'192.168.1.3',openssl);
  const gateway=await createGateway({host,port,tls,pair,directory:output,ports:{learning:api,room:api}});
  await listen(gateway,port);
  const origin='https://'+host+':'+port;
  browser=await chromium.launch({executablePath:process.env.QA_CHROMIUM_EXECUTABLE||undefined});
  const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:360,height:780},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  page.setDefaultTimeout(12000);
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.goto(origin);
  const joinFamily=async()=>{
    const value=pair.fresh().code;
    await page.locator('#pair').fill(value.slice(0,4)+' '+value.slice(4));
    assert.equal((await page.locator('#pair').inputValue()).length,8);
    await page.locator('#submit').tap();
    await page.locator('#family-username input').first().waitFor();
    assert.equal(await page.getByText('本机体验',{exact:true}).count(),0);
    assert.equal(await page.evaluate(()=>typeof window.wordQuestGoBack),'function');
  };
  await joinFamily();
  assert.equal(pair.list().length,1);
  pair.forget(pair.list()[0].id);
  await page.goto(origin);
  await joinFamily();
  assert.equal(pair.list().length,1);
  console.log('Family H5 · real paired gateway, mobile login entry, one-device unlink and re-pair passed.');
} finally {
  await browser?.close();
  for(const server of pending.reverse())if(server.listening){
    server.closeAllConnections();await new Promise(ok=>server.close(ok));
  }
  await rm(state,{recursive:true,force:true});
}
