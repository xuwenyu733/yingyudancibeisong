import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

export const proof=(secret,kind,challenge)=>createHmac('sha256',secret).update('family-lan/v1/'+kind+'/'+challenge).digest('hex');
export const matches=(a,b)=>typeof b==='string' && /^[a-f0-9]{64}$/.test(b) && timingSafeEqual(Buffer.from(a),Buffer.from(b));

export async function identify(port,secret) {
  const endpoint='http://127.0.0.1:'+port;
  const challenge=randomBytes(20).toString('hex');
  const response=await fetch(endpoint+'/health',{redirect:'error',signal:AbortSignal.timeout(2300),headers:{'x-wq-challenge':challenge}})
    .catch(e=>{if(e.cause?.code==='ECONNREFUSED')return null;throw e;});
  if(!response)return null;
  const info=await response.json();
  if(!matches(proof(secret,'owner',challenge),info.proof))throw Error('端口被其他应用占用，未进行操作。');
  return info;
}

export async function stopGateway(config) {
  const secret=await readFile(join(config.state,'pairing.key'));
  const info=await identify(config.ports.pair,secret);
  if (!info) return false;
  const result=await fetch('http://127.0.0.1:'+config.ports.pair+'/stop',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(3200),
    headers:{'x-wq-stop':proof(secret,'stop',info.pidNonce)},
  });
  if(result.status!==200 || await result.text()!=='ok')throw Error('联调服务已变化，没有停止其他程序。');
  return true;
}

// Older builds replied to /stop just before the OS released the socket.
// Only a verified handoff can wait for release. Never kill a port owner.
export async function bindGateway(server, port, host, replacing) {
  for (let attempt = 0; ; attempt++) {
    try {
      server.listen(port, host);
      await once(server, 'listening');
      return;
    } catch (error) {
      if (!replacing || error.code !== 'EADDRINUSE' || attempt >= 5) throw error;
      await delay(40 * 2 ** attempt);
    }
  }
}
