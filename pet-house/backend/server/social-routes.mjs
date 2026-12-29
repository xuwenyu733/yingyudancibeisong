const fail=(status,message)=>Object.assign(new Error(message),{status});
const loopbackHosts = new Set(['localhost','127.0.0.1','::1','[::1]']);
export function localRequest(req,config={}) {
  // A proxy on the same machine can itself be the TCP peer. The database
  // viewer is for the private workstation process only.
  if (config.trustProxy || !loopbackHosts.has(config.httpHost||'127.0.0.1') ||
      config.publicOrigin && !loopbackHosts.has(new URL(config.publicOrigin).hostname)) return false;
  if (!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress)) return false;
  if (Object.keys(req.headers).some(k=>/^(?:forwarded|x-forwarded-.*|x-real-ip|via)$/i.test(k))) return false;
  const site=req.headers['sec-fetch-site'];
  return (!site || site==='same-origin' || site==='none') &&
    (!req.headers.origin || req.headers.origin==='http://'+req.headers.host || req.headers.origin==='https://'+req.headers.host);
}
export function sessionToken(req){const bearer=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization||'');if(bearer)return bearer[1];const match=/(?:^|;\s*)pr_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'');return match?.[1]||'';}
export async function socialRoute({req,res,path,url,service,body,json,config,repository,validate,getIdentity}){
 if(!path.startsWith('/api/v1/social/'))return false;
 const input=async()=>{if(!req.headers['content-type']?.startsWith('application/json'))throw fail(415,'请使用JSON请求');const value=await body(req,65536);if(!value||typeof value!=='object'||Array.isArray(value))throw fail(400,'请求内容无效');return value;};
 const isPost=()=>{if(req.method!=='POST')throw fail(405,'此操作需要POST请求');};
 const address=config.trustProxy?String(req.headers['x-forwarded-for']||req.socket.remoteAddress).split(',')[0].trim():req.socket.remoteAddress;
 const cookie=(token,age=400*86400)=>{const secure=config.publicOrigin?.startsWith('https://')||req.socket.encrypted;res.setHeader('Set-Cookie','pr_session='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+age+(secure?'; Secure':''));};
 if(path==='/api/v1/social/enter'){
  isPost();const data=await input();if(Object.keys(data).length)throw fail(400,'自动进入不需要昵称或密码');const result=await service.enter(sessionToken(req),address,{identity:config.roomAccessEnabled&&getIdentity?await getIdentity():undefined});if(result.persistent===false)cookie('',0);else cookie(result.token);json(res,200,{ok:true,identity:result.identity,created:result.created});return true;
 }
 if(['/api/v1/social/register','/api/v1/social/login','/api/v1/social/logout','/api/v1/social/local-saves','/api/v1/social/import-local'].includes(path))throw fail(410,'登录和注册已移除，请直接进入小屋');
 const me=getIdentity?await getIdentity():await service.authenticate(sessionToken(req));
 if(path==='/api/v1/social/me'&&req.method==='GET'){json(res,200,{ok:true,identity:me});return true;}
 if(path==='/api/v1/social/overview'&&req.method==='GET'){json(res,200,await service.overview(me));return true;}
 if(path==='/api/v1/social/visitors'&&req.method==='GET'){json(res,200,await service.visitors(me));return true;}
 if(path==='/api/v1/social/search'&&req.method==='GET'){json(res,200,{ok:true,user:await service.search(me,url.searchParams.get('id'))});return true;}
 if(path==='/api/v1/social/messages'&&req.method==='GET'){json(res,200,await service.messages(me,url.searchParams.get('peerId'),url.searchParams.get('after'),url.searchParams.get('before')));return true;}
 if(path==='/api/v1/social/reports'&&req.method==='GET'){json(res,200,await service.reports(me));return true;}
 if(path==='/api/v1/social/visit'&&req.method==='GET'){json(res,200,await service.visit(me,url.searchParams.get('id')));return true;}
 isPost();const data=await input();let result;
 if(path==='/api/v1/social/request')result=await service.request(me,data.peerId);
 else if(path==='/api/v1/social/withdraw')result=await service.withdraw(me,data.peerId);
 else if(path==='/api/v1/social/respond'){if(typeof data.accept!=='boolean')throw fail(400,'申请处理选项无效');result=await service.respond(me,data.peerId,data.accept);}
 else if(path==='/api/v1/social/remove')result=await service.remove(me,data.peerId);
 else if(path==='/api/v1/social/block'){if(typeof data.block!=='boolean')throw fail(400,'屏蔽选项无效');result=await service.block(me,data.peerId,data.block);}
 else if(path==='/api/v1/social/clear-chat')result=await service.clearChat(me,data.peerId);
 else if(path==='/api/v1/social/messages-read')result=await service.markRead(me,data.peerId,data.ids);
 else if(path==='/api/v1/social/messages')result=await service.send(me,data);
 else if(path==='/api/v1/social/report')result=await service.report(me,data);
 else if(path==='/api/v1/social/invite')result=await service.invite(me,data.peerId);
 else if(path==='/api/v1/social/invitation')result=await service.respondInvite(me,data.id,data.action);
 else if(path==='/api/v1/social/visit-presence')result=await service.visitPresence(me,data);
 else if(path==='/api/v1/social/visit-action')result=await service.visitAction(me,data);
 else if(path==='/api/v1/social/host-presence')result=await service.hostPresence(me,data);
 else if(path==='/api/v1/social/name')result=await service.rename(me,data.name);
 else throw fail(404,'这个好友操作不存在');
 json(res,200,result);return true;
}
