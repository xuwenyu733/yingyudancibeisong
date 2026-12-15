import { randomBytes, randomInt, timingSafeEqual, createHmac } from 'node:crypto';

const cookieName = '__Host-wq-paired';
const equal = (a,b) => {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left,right);
};
export const codeLifetime = 10 * 60 * 1000;
const duration = 7 * 86400000;

export function pairing(secret, now=Date.now) {
  if (!Buffer.isBuffer(secret) || secret.length !== 32) throw Error('配对密钥无效。');
  let ticket;
  const attempts=new Map();
  const sign = payload => createHmac('sha256',secret).update('paired/v1/'+payload).digest('base64url');
  function fresh() {
    if (!ticket || ticket.expires <= now()) {
      ticket={ code:String(randomInt(10000000,100000000)), expires:now()+codeLifetime };
    }
    return {...ticket};
  }
  function authorized(req) {
    const token=(req.headers.cookie || '').split(/;\s*/).find(part=>part.startsWith(cookieName+'='))?.slice(cookieName.length+1) || '';
    if (!/^\d{13}\.[a-f0-9]{32}\.[a-zA-Z0-9_-]{43}$/.test(token)) return false;
    const [ts,id,mac]=token.split('.');
    return Number(ts)>now() && Number(ts)<=now()+duration && equal(mac,sign(ts+'.'+id));
  }
  function exchange(code,client) {
    for (const [key,attempt] of attempts) if (attempt.until<=now()) attempts.delete(key);
    const row = attempts.get(client) || { count:0, until:now()+60000 };
    if (row.count>=6 || attempts.size>=250) return {status:429};
    attempts.set(client,{...row,count:row.count+1});
    if (!ticket || ticket.expires<=now() || typeof code!=='string' || !equal(code,ticket.code)) return {status:403};
    ticket=undefined;
    attempts.delete(client);
    const payload=String(now()+duration)+'.'+randomBytes(16).toString('hex');
    return { status:200, cookie:cookieName+'='+payload+'.'+sign(payload)+'; Path=/; HttpOnly; SameSite=Strict; Secure; Max-Age='+duration/1000 };
  }
  return {fresh,authorized,exchange};
}
