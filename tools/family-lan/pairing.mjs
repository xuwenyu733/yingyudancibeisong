import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { randomBytes, randomInt, timingSafeEqual, createHmac } from 'node:crypto';

const cookieName = '__Host-wq-paired';
const equal = (a,b) => {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left,right);
};
export const codeLifetime = 10 * 60 * 1000;
const duration = 7 * 86400000;

export function pairing(secret, now=Date.now, register) {
  if (!Buffer.isBuffer(secret) || secret.length !== 32) throw Error('配对密钥无效。');
  let ticket;
  const devices=new Map();
  const pendingRemovals=new Set();
  // Only keep live transports, never the request headers or pairing cookie.
  const connections=new Map();
  function track(id,remaining,channel){
    const group=connections.get(id) || new Set();
    connections.set(id,group);
    const expire=()=>{release();channel.destroy()};
    const timer=setTimeout(expire,remaining);
    timer.unref();
    function release(){
      clearTimeout(timer);
      channel.off('close',release);
      group.delete(expire);
      if(!group.size)connections.delete(id);
    }
    group.add(expire);
    channel.once('close',release);
  }
  if(register) {
    try {
      for (const item of JSON.parse(readFileSync(register,'utf8'))) {
        if(!/^[a-f0-9]{32}$/.test(item.id)||!Number.isSafeInteger(item.expires)||!Number.isSafeInteger(item.since))throw Error('配对清单损坏，请先检查本机记录。');
        if(item.expires>now())devices.set(item.id,item);
      }
    } catch(e){if(e.code!=='ENOENT')throw e;}
  }
  function persist(){
    if(!register)return;
    const temp=register+'.tmp';
    writeFileSync(temp,JSON.stringify([...devices.values()]),{mode:0o600});
    renameSync(temp,register);
    pendingRemovals.clear();
  }
  function list(){
    return [...devices.values()].filter(x=>x.expires>now()&&(!x.revoked||pendingRemovals.has(x.id)))
      .map(({id,since,expires})=>({id,since,expires,...(pendingRemovals.has(id)?{pendingRemoval:true}:{})}));
  }
  function forget(id){
    const device=devices.get(id);if(!device)return false;
    device.revoked=true;
    for(const disconnect of connections.get(id)||[])disconnect();
    // Revoke immediately, but let the parent retry saving a failed removal.
    if(register)pendingRemovals.add(id);
    persist();return true;
  }
  const attempts=new Map();
  const sign = payload => createHmac('sha256',secret).update('paired/v1/'+payload).digest('base64url');
  function fresh() {
    if (!ticket || ticket.expires <= now()) {
      ticket={ code:String(randomInt(10000000,100000000)), expires:now()+codeLifetime };
    }
    return {...ticket};
  }
  function authorized(req,channel) {
    const token=(req.headers.cookie || '').split(/;\s*/).find(part=>part.startsWith(cookieName+'='))?.slice(cookieName.length+1) || '';
    if (!/^\d{13}\.[a-f0-9]{32}\.[a-zA-Z0-9_-]{43}$/.test(token)) return false;
    const [ts,id,mac]=token.split('.');
    if(devices.get(id)?.revoked || (register&&!devices.has(id)))return false;
    const remaining=Number(ts)-now();
    if(remaining<=0 || remaining>duration || !equal(mac,sign(ts+'.'+id)))return false;
    if(channel)track(id,remaining,channel);
    return true;
  }
  function exchange(code,client) {
    for (const [key,attempt] of attempts) if (attempt.until<=now()) attempts.delete(key);
    const row = attempts.get(client) || { count:0, until:now()+60000 };
    if (row.count>=6 || attempts.size>=250) return {status:429};
    attempts.set(client,{...row,count:row.count+1});
    if (!ticket || ticket.expires<=now() || typeof code!=='string' || !equal(code,ticket.code)) return {status:403};
    const since=now(),id=randomBytes(16).toString('hex'),expires=since+duration;
    for(const [key,item] of devices)if(item.expires<=since)devices.delete(key);
    devices.set(id,{id,since,expires});
    try{persist()}catch{
      devices.delete(id);
      return {status:503};
    }
    ticket=undefined;
    attempts.delete(client);
    const payload=String(expires)+'.'+id;
    return { status:200, cookie:cookieName+'='+payload+'.'+sign(payload)+'; Path=/; HttpOnly; SameSite=Strict; Secure; Max-Age='+duration/1000 };
  }
  return {fresh,authorized,exchange,list,forget};
}
