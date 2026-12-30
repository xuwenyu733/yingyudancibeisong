import { createServer } from 'node:https';
import { request as upstream } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat, realpath } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { isIP } from 'node:net';
import { createRequire } from 'node:module';
const QRCode = createRequire(new URL('../../pet-house/backend/package.json', import.meta.url))('qrcode');
import { privateAddress } from './certificate.mjs';
import { pairPage } from './pages.mjs';

// These are application routes, never a general-purpose forwarder. In
// particular a LAN request must not be treated like a local database admin.
const learning = [
  /^\/api\/auth\/(?:guardian\/(?:unlock|lock|privacy|review|erase|room)|family\/(?:login|register|confirm|recovery-code|reset)|devices(?:\/revoke-others|\/[a-f0-9-]{36}\/(?:revoke|alias))?|logout)$/,
  /^\/api\/children\/offline-import$/,
  /^\/api\/children(?:\/[A-Za-z0-9_-]+\/(?:current|daily-goal|textbook))?$/,
  /^\/api\/(?:textbooks|units\/[\w.-]+\/words|wrong-words|reports\/weekly|reminders\/(?:status|enabled|accept|preview))$/,
  /^\/api\/study\/(?:today|learned\/[\w.-]+|review|practice|sessions|context-evidence|continuity(?:\/[a-f0-9-]{36})?)$/,
  /^\/api\/economy\/(?:wallet|shop|inventory|missions|check-in|(?:shop|inventory|tasks)\/[\w.-]+\/(?:buy|equip|claim|disable))$/,
  /^\/api\/pronunciation\/[a-f0-9]{24}\.mp3$/,
];
const rooms = [
  /^\/api\/v1\/room-access\/(?:ticket|redeem|status|revoke|heartbeat|guardian)$/,
  /^\/api\/v1\/(?:save|economy\/action|life\/(?:state|gallery|action)|designs\/(?:publish|revoke|current|s[0-9a-f]{24}|\d{4}))$/,
  /^\/api\/v1\/social\/(?:enter|me|overview|visitors|search|messages|messages-read|clear-chat|visit|request|respond|withdraw|remove|block|report|reports|invite|invitation|visit-presence|visit-action|host-presence|name|updates-ticket)$/,
];
const mime = { '.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript',
  '.webmanifest':'application/manifest+json','.json':'application/json','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml',
  '.mp3':'audio/mpeg','.jpg':'image/jpeg','.jpeg':'image/jpeg','.ico':'image/x-icon','.ttf':'font/ttf','.woff2':'font/woff2',
  '.woff':'font/woff','.avif':'image/avif','.wasm':'application/wasm','.bin':'application/octet-stream','.glb':'model/gltf-binary',
};
export function serviceFor(path) {
  if (!/^\/api\/[A-Za-z0-9_/.-]+$/.test(path) || path.includes('..') || path.includes('//')) return;
  if (learning.some(re=>re.test(path))) return 'learning';
  if (rooms.some(re=>re.test(path))) return 'room';
}
const fail = (res, status, message='这里没有可打开的学习内容。') => {
  if (res.headersSent) return res.destroy();
  res.writeHead(status,{'Content-Type':'application/json;charset=utf-8'}).end(JSON.stringify({ok:false,message}));
};
const html = (res,page) => res.writeHead(200,{'Content-Type':'text/html;charset=utf-8',
  'Content-Security-Policy':"default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"}).end(page);

function sameOrigin(req,host,port) {
  if (req.headers.host !== host+':'+port || !isIP(req.socket.remoteAddress)) return false;
  const origin = 'https://'+host+':'+port;
  if (req.headers.origin && req.headers.origin !== origin) return false;
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin !== origin) return false;
  // Top-level navigations from a QR reader are allowed. Cross-site downloads,
  // embedded pages and fetches do not get access to either local service.
  return !req.headers['sec-fetch-site'] || ['none','same-origin'].includes(req.headers['sec-fetch-site']) ||
    (req.method==='GET' && req.headers['sec-fetch-dest']==='document');
}

async function body(req,limit) {
  let length=0;
  if (!Number.isSafeInteger(+req.headers['content-length']) && !req.headers['transfer-encoding']) return Buffer.alloc(0);
  if (+req.headers['content-length']>limit) throw Error('body');
  const parts=[];
  for await (const part of req) {
    length+=part.length;
    if (length>limit) throw Error('body');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

// The PC service knows only its loopback web origin. Bind a successful
// publication to this gateway, without exposing a ticket or a pairing code.
async function mobileDesign(response,res,origin,allowEmpty) {
  try {
    const parts=[];
    let size=0;
    for await (const part of response) {
      if ((size+=part.length)>262144) throw Error('design reply too large');
      parts.push(part);
    }
    const result=JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (allowEmpty && result.ok === true && result.code === null) {
      res.writeHead(response.statusCode,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify({ok:true,code:null}));
      return;
    }
    if (result.ok !== true || typeof result.code !== 'string' ||
        !/^(?:\d{4}|s[0-9a-f]{24})$/.test(result.code)) throw Error('invalid receipt');
    const url=new URL('/',origin);
    url.searchParams.set('design',result.code);
    const qrImage=await QRCode.toDataURL(url.href,{width:192,margin:2,errorCorrectionLevel:'M'});
    const data=JSON.stringify({...result,shareUrl:url.href,qrImage});
    res.writeHead(response.statusCode,{'Content-Type':'application/json; charset=utf-8'}).end(data);
  } catch {
    fail(res,502,'暂时无法读取装修码，请重新查看。');
  }
}

async function proxy(req,res,service,port,origin) {
  const write=req.method==='POST' || req.method==='PUT';
  if (req.method==='PUT' && !req.url.startsWith('/api/v1/save?')) return fail(res,405);
  const headers={host:'127.0.0.1:'+port};
  if (service==='room') headers.origin='http://127.0.0.1:'+port;
  for (const k of ['authorization','user-agent','x-learning-child','x-guardian-grant','range','if-range','if-none-match']) {
    if (req.headers[k]) headers[k]=req.headers[k];
  }
  if (write && !/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return fail(res,415,'请从学习页面操作。');
  const payload = write ? await body(req,service==='room' ? 3000000 : 105000).catch(()=>null) : null;
  if (res.destroyed) return;
  if (write && !payload) return fail(res,413,'内容太大，请缩小后再试。');
  if (write) {
    headers['content-type']='application/json';
    headers['content-length']=String(payload.length);
  }
  const target=upstream({hostname:'127.0.0.1',port,method:req.method,path:req.url,headers,timeout:req.url === '/api/auth/guardian/erase' ? 90000 : 12500},response=>{
    const route=req.url.split('?')[0];
    const current=req.method==='GET' && route==='/api/v1/designs/current';
    if (service==='room' && (current || (req.method==='POST' && route==='/api/v1/designs/publish')) &&
        response.statusCode>=200 && response.statusCode<300) {
      void mobileDesign(response,res,origin,current);
      return;
    }
    const allowed={};
    for (const k of ['content-type','content-length','accept-ranges','content-range','etag','retry-after','x-request-id']) {
      if (response.headers[k]) allowed[k]=response.headers[k];
    }
    if (req.url.startsWith('/api/pronunciation/') && response.headers['cache-control']) allowed['cache-control']=response.headers['cache-control'];
    response.on('error',()=>res.destroy());
    res.writeHead(response.statusCode||502,allowed);
    response.pipe(res);
  });
  let timedOut=false;
  target.on('error',()=>fail(res,timedOut?504:502,timedOut?(write?'等待结果较久，可能已经保存。请先核对记录再决定是否重试。':'读取超时，请重新加载。'):'家庭电脑上的服务暂时没启动，请稍后重试。'));
  target.on('timeout',()=>{timedOut=true;target.destroy();});
  res.once('close',()=>{ if(!res.writableFinished) target.destroy(); });
  target.end(payload || undefined);
}

function notices(req,socket,head,port) {
  const protocol=req.headers['sec-websocket-protocol'];
  if (!/^wq\.[a-f0-9]{48}$/.test(protocol||'') || !/^[A-Za-z0-9+/]{22}==$/.test(req.headers['sec-websocket-key']||'') ||
      req.headers['sec-websocket-version']!=='13' || req.headers.upgrade?.toLowerCase()!=='websocket') return socket.destroy();
  const target=upstream({hostname:'127.0.0.1',port,path:'/api/v1/social/updates',method:'GET',headers:{
    'origin':'http://127.0.0.1:'+port,connection:'Upgrade',upgrade:'websocket','sec-websocket-protocol':protocol,
    'sec-websocket-version':'13','sec-websocket-key':req.headers['sec-websocket-key'],
  },timeout:6000});
  target.on('timeout',()=>target.destroy());
  target.on('error',()=>socket.destroy());
  target.on('response',response=>{response.resume();socket.destroy();});
  target.on('upgrade',(res,other,first)=>{
    other.on('error',()=>socket.destroy());
    other.on('close',()=>socket.destroy());
    socket.on('close',()=>other.destroy());
    if (socket.destroyed || res.statusCode!==101 || res.headers['sec-websocket-protocol']!==protocol) {
      socket.destroy(); other.destroy(); return;
    }
    socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: '+
      res.headers['sec-websocket-accept']+'\r\nSec-WebSocket-Protocol: '+protocol+'\r\n\r\n');
    if(first.length) socket.write(first);
    if(head.length) other.write(head);
    other.pipe(socket).pipe(other);
  });
  target.end();
}

async function staticFile(req,res,root,path) {
  let relative;
  try { relative=decodeURIComponent(path).slice(1); } catch { return fail(res,404); }
  if (!relative) relative='index.html';
  if (relative==='room/') relative='room/index.html';
  if (relative.split('/').some(s=>!s || s.startsWith('.') || /[:\\?#\x00-\x1f]/.test(s))) return fail(res,404);
  if (!/^(?:index\.html|course-worker\.js|assets\/.+|static\/.+|room\/(?:index\.html|site\.webmanifest|[\w.-]+\.(?:js|mjs|css|json)|(?:assets|characters|frameworks|vendor)\/.+))$/.test(relative)) return fail(res,404);
  const type=mime[extname(relative).toLowerCase()];
  if (!type) return fail(res,404);
  const target=await realpath(resolve(root,relative));
  if (!target.startsWith(root+sep)) return fail(res,404);
  const info=await stat(target);
  if (!info.isFile()) return fail(res,404);
  const headers={'Content-Type':type,'Content-Length':info.size,'Accept-Ranges':'bytes'};
  let start=0, end=info.size-1, status=200;
  const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
  if (range) {
    start=Number(range[1]); end=range[2]?Math.min(end,Number(range[2])):end;
    if (start>end || start>=info.size) return res.writeHead(416,{'Content-Range':'bytes */'+info.size}).end();
    status=206;
    headers['Content-Range']='bytes '+start+'-'+end+'/'+info.size;
    headers['Content-Length']=end-start+1;
  }
  if (relative.startsWith('assets/')) headers['Cache-Control']='private, max-age=604800, immutable';
  res.writeHead(status,headers);
  if (req.method==='HEAD'|| info.size===0) return res.end();
  createReadStream(target,{start,end}).on('error',()=>res.destroy()).pipe(res);
}

export async function createGateway({host,port,tls,ports,directory,pair}) {
  if (!privateAddress(host) && host!=='127.0.0.1') throw Error('仅允许本机或家庭局域网。');
  const root=await realpath(directory);
  const server=createServer({key:tls.key,cert:tls.cert,minVersion:'TLSv1.2',maxHeaderSize:16000},async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','SAMEORIGIN');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    if (!sameOrigin(req,host,port)) return fail(res,403);
    if (!/^(?:GET|HEAD|POST|PUT)$/.test(req.method) || !/^\/[^/]/.test(req.url+'?') || /[\\#]/.test(req.url)) return fail(res,400);
    const path=req.url.split('?')[0];
    try {
      if (path==='/connect' && req.method==='POST') {
        if (!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return fail(res,415);
        const data=await body(req,96).then(b=>JSON.parse(b.toString('utf8'))).catch(()=>({}));
        const {status,cookie}=pair.exchange(data?.code,req.socket.remoteAddress);
        if(status===429)res.setHeader('Retry-After','60');
        if(status===503)return fail(res,503,'电脑未能保存配对，请检查电脑存储空间后重试。');
        if(status!==200)return fail(res,status,status===429?'尝试太多，请等一分钟再试。':'配对码已用过、已过期或不正确，请看电脑上的新码。');
        res.writeHead(200,{'Content-Type':'application/json','Set-Cookie':cookie}).end('{"ok":true}');
        return;
      }
      const paired=pair.authorized(req,res);
      if(path==='/connection'&&req.method==='GET')return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({paired}));
      if (!paired && (path==='/' || path==='/connect' || path==='/index.html') && req.method==='GET') return html(res,pairPage());
      if (!paired) return fail(res,428,'请在家庭电脑上打开配对页，用手机重新配对。');
      if (path==='/connect') return res.writeHead(303,{Location:'/'}).end();
      if (path==='/api/auth/options' && req.method==='GET') {
        res.writeHead(200,{'Content-Type':'application/json'}).end('{"browserEnabled":false}'); return;
      }
      // The embedded room checks capabilities before it redeems its ticket.
      // Never expose operational fields or a PC loopback URL to paired phones.
      if (path==='/api/v1/status' && req.method==='GET') {
        const info=await fetch('http://127.0.0.1:'+ports.room+'/api/v1/status',{
          signal:AbortSignal.timeout(1800),redirect:'error',
        }).then(r=>r.ok?r.json():null).catch(()=>null);
        if(info?.roomAccess!==true || info?.localOnly!==true) return fail(res,503,'小屋暂时没有连接，请先在电脑上检查小屋服务。');
        const features=['roomAccess','social','designCodes','life','economy','timeLimits','juniorStyle'];
        res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({
          ok:true, ...Object.fromEntries(features.map(key=>[key,info[key]===true])),
          learningWeb:'https://'+host+':'+port,
        }));
        return;
      }
      const service=serviceFor(path);
      if (service==='room' && !['/api/v1/room-access/ticket','/api/v1/room-access/redeem','/api/v1/room-access/guardian'].includes(path) &&
          !/^Bearer [0-9a-f]{64}$/.test(req.headers.authorization||'')) {
        return fail(res,401,'请从家庭学习页重新进入小屋。');
      }
      if (service) return await proxy(req,res,service,ports[service],'https://'+host+':'+port);
      if (req.method!=='GET' && req.method!=='HEAD') return fail(res,404);
      return await staticFile(req,res,root,path);
    } catch { fail(res,404); }
  });
  server.on('upgrade',(req,socket,head)=>{
    socket.on('error',()=>socket.destroy());
    if (req.method!=='GET' || req.url!=='/api/v1/social/updates' || req.headers.origin!=='https://'+host+':'+port ||
        !sameOrigin(req,host,port) || !pair.authorized(req,socket)) return socket.destroy();
    notices(req,socket,head,ports.room);
  });
  server.maxConnections=70;
  server.requestTimeout=25000;
  server.headersTimeout=12000;
  server.keepAliveTimeout=4000;
  return server;
}
