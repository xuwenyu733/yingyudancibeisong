import {resolveRuleRoot} from './rule-package.mjs';
import {createVisitNotices} from './visit-notices.mjs';
import {createRequestAdmission,requestAddress} from './request-admission.mjs';
import {createSessionMaintenance} from './session-maintenance.mjs';
import {createEconomicAuthority} from './economic-authority.mjs';
import {createRoomUsageService} from './room-usage-service.mjs';
import {createRoomEntryService} from './room-entry-service.mjs';
import QRCode from 'qrcode';
import {createRoomLifeService} from './room-life-service.mjs';
import {privacyTables} from './room-privacy.mjs';
import {createDesignService} from './design-service.mjs';
import {createServer} from 'node:http';
import {readFile,stat,realpath} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import mysql from 'mysql2/promise';
import {loadConfig,connectionOptions,assertSafeExposure,learningHosts} from './config.mjs';
import {createValidator,MAX_BODY,validNamespace} from './validation.mjs';
import {createSaveRepository} from './repository.mjs';
import {pathToFileURL} from 'node:url';
import {createSocialService} from './social-service.mjs';
import {socialRoute,localRequest,sessionToken} from './social-routes.mjs';

export function viewerColumn(name) {
  const quoted = mysql.escapeId(name,true);
  // Mask before serialisation and before transferring large images to Node.
  if (/^(?:password(?:_hash|_salt)?|(?:ticket|token|session)_hash|status_proof|avatar_data_url|image|value_text|照片内容|头像数据)$/i.test(name)) {
    return "'[受保护]' AS " + quoted;
  }
  if (/^(?:snapshot_json|drawing_json|.*_json|storage_key)$/i.test(name)) {
    return "CASE WHEN OCTET_LENGTH("+quoted+")>2048 THEN CONCAT('[内容共 ',OCTET_LENGTH("+quoted+"),' 字节]') ELSE CAST("+quoted+" AS CHAR) END AS "+quoted;
  }
  return quoted;
}
export async function createAppServer(config,{pool=mysql.createPool(connectionOptions(config)),roomClock,learningFetcher,admissionClock=Date.now}={}){
  assertSafeExposure(config);
  const {origins:roomOrigins,external}=learningHosts(config);
  const ancestors = ["'self'", ...[...roomOrigins].filter(value=>value!=='null')].join(' ');
  const publicRoot=await realpath(resolve(config.sourceRoot));
  const sourceRoot=await resolveRuleRoot();
  await pool.query('SELECT 1');
  const validate=await createValidator(sourceRoot),repository=createSaveRepository(pool,validate,{sourceRoot});
  const [tableRows]=await pool.execute("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE IN ('BASE TABLE','VIEW')");
  const tables=new Set(tableRows.map(row=>row.TABLE_NAME));
  const [ageChecks]=await pool.execute("SELECT CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME='ck_settings_age'");
  const juniorStyle=ageChecks.some(row=>String(row.CHECK_CLAUSE).replaceAll("\\'","'").includes("'junior'"));
  const managedChat=tables.has('room_chat_policy')&&tables.has('room_chat_reports');
  const managedVisits=tables.has('room_visit_policy');
  const managedSharing=privacyTables.every(table=>tables.has(table));
  const notices=createVisitNotices();
  const social=config.socialEnabled?createSocialService(pool,{onVisitChange:notices.wake,managedSharing,repository,validate,sourceRoot,managedChat,managedVisits,requireChatPolicy:process.env.NODE_ENV==='production',requireVisitPolicy:process.env.NODE_ENV==='production'}):null;
  if(social&&!tables.has('social_accounts')){await pool.end();throw new Error('数据库需要好友升级，请先备份并运行 npm run migrate:social');}
  if(social){const [identityColumns]=await pool.execute("SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='social_accounts' AND COLUMN_NAME='password_hash'");if(identityColumns[0]?.IS_NULLABLE!=='YES'){await pool.end();throw new Error('需要免登录数据库升级，请先备份并运行升级好友数据库.cmd');}}
  if(social&&config.designCodesEnabled&&!tables.has('social_room_designs')){await pool.end();throw new Error('请先备份，再运行升级装修码数据库.cmd');}
  let designs=null;
  if(social&&config.designCodesEnabled){
    const [columns]=await pool.execute("SELECT CHARACTER_MAXIMUM_LENGTH AS size FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='social_room_designs' AND COLUMN_NAME='design_code'");
    designs=await createDesignService(pool,{repository,validate,sourceRoot,managedSharing,withGallery:tables.has('room_life_posts'),extendedCodes:Number(columns[0]?.size)>=25});
  }
  const learningWeb=new URL(config.learningWebOrigin || (external && config.publicOrigin) || 'http://127.0.0.1:5174');
  if(!/^https?:$/.test(learningWeb.protocol)||learningWeb.username||learningWeb.password||learningWeb.href!==learningWeb.origin+'/')throw new Error('学习网页地址须为 HTTP 或 HTTPS 源地址');
  if(config.roomAccessEnabled&&(!social||!['room_usage_days','room_usage_sessions','room_entry_tickets'].every(name=>tables.has(name)))){await pool.end();throw new Error('请先备份并安装仓鼠屋在线记录与身份桥接表，启动不会自动修改数据库');}
  const usage=config.roomAccessEnabled?createRoomUsageService(pool,{clock:roomClock}):null;
  if(config.lifeEnabled&&usage&&!['room_life_accounts','room_life_requests','room_life_photos','room_life_posts','room_life_reactions','room_life_favorites'].every(name=>tables.has(name))){await pool.end();throw new Error('请先备份并运行升级小屋生活数据库.cmd；启动不会自动建表');}
  const life=config.lifeEnabled&&usage?await createRoomLifeService(pool,{repository,validate,sourceRoot,managedSharing,designCodes:!!designs,clock:roomClock}):null;
  const economy=life?await createEconomicAuthority(pool,{repository,validate,sourceRoot,managedSharing,clock:roomClock,learningApi:config.learningApi,learningIdentityNamespace:config.learningIdentityNamespace,learningFetcher,persistentCursor:tables.has('room_learning_sync')}):null;
  const entry=usage?createRoomEntryService(pool,{tables,onErased:key=>social.forgetRoom(key),learningApi:config.learningApi,learningIdentityNamespace:config.learningIdentityNamespace,managedVisits,deviceBindings:tables.has('room_device_bindings'),fetcher:learningFetcher,onVerifiedIdentity:economy?({accountKey,authorization,child})=>economy.syncLearning(accountKey,authorization,child.id,{budgetMs:650}):undefined}):null;
  const socialConfig={...config,sourceRoot,sourceModuleUrl:pathToFileURL(resolve(sourceRoot,'estate-state.mjs')).href};
  const socialRepository={...repository,pool};
  if(!tables.has('room_world_saves')){await pool.end();throw Object.assign(new Error('数据库尚未安装世界存档表。请先备份，再由管理员显式运行 npm run migrate:worlds；启动不会自动修改数据库'),{code:'SCHEMA_MIGRATION_REQUIRED'});}
  const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.glb':'model/gltf-binary','.mp3':'audio/mpeg','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.woff2':'font/woff2','.md':'text/plain; charset=utf-8'};
  const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));};
  async function body(req,max=MAX_BODY){let size=0,chunks=[];for await(const chunk of req){size+=chunk.length;if(size>max)throw Object.assign(new Error('请求内容太大'),{status:413});chunks.push(chunk);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
  const admission=createRequestAdmission({now:admissionClock});
  const maintenance=social?createSessionMaintenance(pool,{privacy:managedSharing,chats:tables.has('social_messages'),designs:tables.has('social_room_designs'),tickets:!!entry,life:!!life,clock:roomClock,onError:()=>console.warn('过期记录清理暂未完成，将在下一轮重试')}):null;
  const server=createServer(async(req,res)=>{
    const releases=[];
    try{
      const host=req.headers.host||'',port=server.address()?.port;const origins=new Set([`http://127.0.0.1:${port}`,`http://localhost:${port}`]);
      if(config.publicOrigin)origins.add(config.publicOrigin);
      const allowedHosts=new Set([...origins].map(origin=>new URL(origin).host));
      const apiCors=/^\/api\/v1\/(?:room-access(?:\/|$)|life(?:\/|$)|economy(?:\/|$)|social\/|designs\/|save(?:\?|$)|status(?:\?|$))/.test(req.url||'');
      if(external)res.setHeader('Content-Security-Policy','frame-ancestors '+ancestors);
      const cors=apiCors&&roomOrigins.has(req.headers.origin);
      if(!allowedHosts.has(host)||req.headers.origin&&!origins.has(req.headers.origin)&&!cors)return json(res,403,{ok:false,message:'请求来源与本站不一致'});
      if(cors){res.setHeader('Access-Control-Allow-Origin',req.headers.origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Methods','GET, POST, PUT, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');}
      if(req.method==='OPTIONS'&&cors){res.writeHead(204);res.end();return;}
      const url=new URL(req.url,'http://'+host),path=url.pathname;
      const address=requestAddress(req,config),guard=(key,policy)=>releases.push(admission.enter(key,policy));
      if(path.startsWith('/api/')){guard('api:global',{max:12000,concurrency:64});guard('api:ip:'+address,{max:600,concurrency:16});}
      let identityPromise;
      const getIdentity=()=>identityPromise??=(async()=>{
        if(!social)throw Object.assign(Error('账号服务未启用'),{status:503});
        const token=sessionToken(req);
        const me=await social.authenticate(token);
        if(entry&&me.accountKey.startsWith('learner-'))await entry.verifySession(token);
        return me;
      })();
      if(path==='/api/v1/room-access/ticket'||path==='/api/v1/room-access/redeem'){
        const kind=path.endsWith('/ticket')?'ticket':'redeem';guard(kind+':global',{max:kind==='ticket'?240:480,concurrency:16});guard(kind+':ip:'+address,{max:kind==='ticket'?20:40,concurrency:4});
      }
      if(path==='/api/v1/status')return json(res,200,{ok:true,database:config.database,storage:'mysql',social:!!social,designCodes:!!designs,roomAccess:!!usage,life:!!life,economy:!!economy,timeLimits:false,juniorStyle,learningWeb:learningWeb.origin,localOnly:(config.httpHost||'127.0.0.1')==='127.0.0.1'});
      if(path==='/api/v1/economy/action'){
        if(!economy)return json(res,503,{ok:false,message:'资产服务尚未连接，请稍后重试'});
        const me=await getIdentity();if(!me.accountKey.startsWith('learner-'))return json(res,403,{ok:false,message:'请从学习账号进入仓鼠屋'});
        if(req.method!=='POST')return json(res,405,{ok:false,message:'此操作需要POST请求'});
        if(!req.headers['content-type']?.startsWith('application/json'))return json(res,415,{ok:false,message:'请使用JSON请求'});
        guard('assets:global',{max:600,concurrency:4});guard('economy:'+me.accountKey,{max:90,concurrency:2});
        return json(res,200,await economy.act(me.accountKey,await body(req)));
      }
      if(path.startsWith('/api/v1/life/')){
        if(!life)return json(res,503,{ok:false,message:'小屋生活还未安装，请先升级仓鼠屋数据库'});
        const me=await getIdentity();if(!me.accountKey.startsWith('learner-'))return json(res,403,{ok:false,message:'请从学习账号进入仓鼠屋'});
        guard('life:'+me.accountKey,{max:120,concurrency:2});
        if(path==='/api/v1/life/state'&&req.method==='GET')return json(res,200,await life.state(me.accountKey,{album:url.searchParams.get('album')==='1',receipt:url.searchParams.get('receipt')}));
        if(path==='/api/v1/life/gallery'&&req.method==='GET')return json(res,200,await life.gallery(me.accountKey,{page:Number(url.searchParams.get('page')||0),favorites:url.searchParams.get('favorites')==='1',cursor:url.searchParams.get('cursor')}));
        if(path==='/api/v1/life/action'&&req.method==='POST'){
          if(!req.headers['content-type']?.startsWith('application/json'))return json(res,415,{ok:false,message:'请使用JSON请求'});
          return json(res,200,await life.act(me.accountKey,await body(req,220000)));
        }
        return json(res,405,{ok:false,message:'不支持这项小屋生活操作'});
      }
      if(usage&&path.startsWith('/api/v1/room-access/')){
        if(path==='/api/v1/room-access/guardian'&&req.method==='POST'){
          if(!managedChat)return json(res,503,{ok:false,message:'好友管理数据库尚未升级'});
          if(!req.headers['content-type']?.startsWith('application/json'))return json(res,415,{ok:false,message:'请使用JSON请求'});
          guard('guardian:'+address,{max:12,concurrency:1});
          const data=await body(req,2048);
          // The entry service validates the action and credentials together so
          // callers cannot combine legacy family credentials with an erasure.
          return json(res,200,await entry.guardian(req.headers.authorization,data));
        }
        if(path==='/api/v1/room-access/ticket'&&req.method==='POST'){
          if(!req.headers['content-type']?.startsWith('application/json'))return json(res,415,{ok:false,message:'请使用JSON请求'});
          const data=await body(req,2048);if(!data||Array.isArray(data)||typeof data!=='object'||Object.keys(data).some(key=>key!=='childId')||(data.childId!==undefined&&(typeof data.childId!=='string'||!/^[a-zA-Z0-9_-]{1,160}$/.test(data.childId))))return json(res,400,{ok:false,message:'入屋孩子档案格式无效'});
          return json(res,200,await entry.ticket(req.headers.authorization,data.childId));
        }
        if(path==='/api/v1/room-access/redeem'&&req.method==='POST'){
          if(!req.headers['content-type']?.startsWith('application/json'))return json(res,415,{ok:false,message:'请使用JSON请求'});const data=await body(req,2048);if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).some(key=>key!=='ticket'&&key!=='childId'))return json(res,400,{ok:false,message:'入屋凭据格式无效'});
          return json(res,200,await entry.redeem(data.ticket,data.childId));
        }
        const me=await getIdentity();if(!me.accountKey.startsWith('learner-'))return json(res,403,{ok:false,message:'请从学习账号进入仓鼠屋'});
        if(path==='/api/v1/room-access/revoke'&&req.method==='POST'){
          if(!req.headers['content-type']?.startsWith('application/json'))return json(res,415,{ok:false,message:'请使用JSON请求'});
          const data=await body(req,2048);if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).some(key=>key!=='all')||(data.all!==undefined&&typeof data.all!=='boolean'))return json(res,400,{ok:false,message:'退出请求格式无效'});
          guard('revoke:'+me.accountKey,{max:10,concurrency:1});const result=await social.revoke(me,sessionToken(req),{all:data.all===true});notices.drop(me.accountKey);res.setHeader('Set-Cookie','pr_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'+(config.publicOrigin?.startsWith('https://')?'; Secure':''));return json(res,200,result);
        }
        if(path==='/api/v1/room-access/status'&&req.method==='GET')return json(res,200,await usage.update(me.accountKey));
        if(path==='/api/v1/room-access/heartbeat'&&req.method==='POST'){
          const data=await body(req,2048);if(!data||Object.keys(data).some(key=>!['sessionId','sequence','active'].includes(key)))return json(res,400,{ok:false,message:'心跳格式无效'});
          return json(res,200,await usage.update(me.accountKey,data));
        }
        return json(res,405,{ok:false,message:'不支持此在线记录操作'});
      }
      if(usage&&/^\/api\/v1\/(?:social\/|designs\/|save$)/.test(path)){
        const me=await getIdentity();if(!me.accountKey.startsWith('learner-'))return json(res,403,{ok:false,code:'LEARNER_REQUIRED',message:'请从已登录的学习页面进入仓鼠屋'});

      }
      if(social&&path==='/api/v1/social/updates-ticket'){
        if(req.method!=='POST'||!req.headers.origin||!req.headers['content-type']?.startsWith('application/json'))return json(res,400,{ok:false,message:'需要从小屋发起连接'});
        const me=await getIdentity();
        guard('notices:'+me.accountKey,{max:30,concurrency:2});
        await body(req,128);
        return json(res,200,notices.issue(me.accountKey,req.headers.origin));
      }
      if(path.startsWith('/api/v1/designs/')){
        if(!designs)return json(res,503,{ok:false,code:'DESIGNS_OFFLINE',message:'装修分享尚未连接，请连接数据库后刷新'});
        const me=await getIdentity();
        try{
          const shareReceipt=async published=>{
            if(!published.code)return json(res,200,published);
            const link=new URL('/partner',learningWeb);
            link.searchParams.set('design',published.code);
            const qrImage=await QRCode.toDataURL(link.href,{width:192,margin:2,errorCorrectionLevel:'M'});
            return json(res,200,{...published,shareUrl:link.href,qrImage});
          };
          if(path==='/api/v1/designs/current'&&req.method==='GET'){
            return await shareReceipt(await designs.current(me,url.searchParams.get('roomId')));
          }
          if((path==='/api/v1/designs/publish'||path==='/api/v1/designs/revoke')&&req.method==='POST'){
            if(!req.headers['content-type']?.startsWith('application/json'))return json(res,415,{ok:false,message:'请使用JSON请求'});
            const allowed=path.endsWith('/publish')?['roomId','expectedRevision','includeRoomName','includeDrawings']:['roomId'];
            const data=await body(req,2048);
            if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).some(key=>!allowed.includes(key))){
              return json(res,400,{ok:false,message:'发布请求格式无效'});
            }
            if(path==='/api/v1/designs/revoke')return json(res,200,await designs.revoke(me,data.roomId));
            return await shareReceipt(await designs.publish(me,data.roomId,data));
          }
          if(req.method==='GET'&&/^\/api\/v1\/designs\/(?:\d{4}|s[0-9a-f]{24})$/.test(path))return json(res,200,await designs.find(me,path.slice('/api/v1/designs/'.length)));
          return json(res,400,{ok:false,message:'请输入装修码或有效的分享链接'});
        }catch(error){if(error.status)return json(res,error.status,{ok:false,code:error.code,message:error.message});throw error;}
      }
      if(social&&await socialRoute({req,res,path,url,service:social,body,json,config:socialConfig,repository:socialRepository,validate,getIdentity}))return;
      if(!localRequest(req,config)&&(path.startsWith('/database')||path==='/api/v1/schema'||path==='/api/v1/rows'))return json(res,403,{ok:false,message:'数据库管理只允许在服务器本机查看'});
      if(path==='/api/v1/save'){
        const namespace=url.searchParams.get('namespace');if(!validNamespace(namespace))return json(res,400,{ok:false,message:'账户存档编号无效'});
        if(social){const me=await getIdentity();if(me.accountKey!==namespace)return json(res,403,{ok:false,message:'不能读取或修改其他账号的私人存档'});}
        guard('save:'+namespace,{max:90,concurrency:2});
        if(req.method==='GET')return json(res,200,await repository.load(namespace,{includePlayerReceipt:true}));
        if(req.method==='PUT'){
          guard('assets:global',{max:600,concurrency:4});
          if(!req.headers['content-type']?.startsWith('application/json'))return json(res,415,{ok:false,message:'请使用JSON存档'});
          const input=await body(req);if(Object.keys(input).some(k=>!['baseRevision','entries'].includes(k)))throw new Error('存档请求含未知字段');
          const result=await repository.save(namespace,input.baseRevision,input.entries,{protectAssets:!!social,requiresIdentity:!!social});return json(res,result.ok?200:409,result);
        }
        return json(res,405,{ok:false,message:'不支持此存档操作'});
      }
      if(path==='/api/v1/schema'&&req.method==='GET'){
        const [schema]=await pool.execute("SELECT TABLE_NAME table_name,TABLE_TYPE table_type,TABLE_COMMENT table_comment FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
        const [columns]=await pool.execute('SELECT TABLE_NAME table_name,COLUMN_NAME column_name,COLUMN_TYPE column_type,COLUMN_KEY column_key,IS_NULLABLE is_nullable,COLUMN_COMMENT column_comment FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME,ORDINAL_POSITION');
        return json(res,200,{ok:true,database:config.database,tables:schema,columns});
      }
      if(path==='/api/v1/rows'&&req.method==='GET'){
        const table=url.searchParams.get('table'),namespace=url.searchParams.get('namespace'),roomId=url.searchParams.get('room_id');if(!tables.has(table))return json(res,400,{ok:false,message:'请从表目录选择'});
        if(roomId&&(!validNamespace(namespace)||!/^room-[1-6]$/.test(roomId)))return json(res,400,{ok:false,message:'按楼层查看时请选择有效的存档空间和楼层ID'});
        const [cols]=await pool.execute('SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION',[table]);const names=cols.map(c=>c.COLUMN_NAME),key=['account_key','namespace','账户键','账号编号'].find(name=>names.includes(name)),roomKey=['room_id','楼层编号'].find(name=>names.includes(name));
        // Large JSON and binary values remain recoverable in SQL, but are summarized in the browser.
        const projection=names.map(viewerColumn).join(',');
        if(roomId&&!roomKey)return json(res,400,{ok:false,message:'此表没有独立楼层字段，请清空楼层筛选'});
        const where=[],values=[];if(key&&namespace){where.push('`'+key+'`=?');values.push(namespace);}if(roomId){where.push('`'+roomKey+'`=?');values.push(roomId);}
        const [rows]=await pool.execute(`SELECT ${projection} FROM ${mysql.escapeId(table,true)}${where.length?' WHERE '+where.join(' AND '):''} LIMIT 100`,values);
        return json(res,200,{ok:true,table,columns:names,rows,limit:100});
      }
      if(req.method!=='GET'&&req.method!=='HEAD')return json(res,405,{ok:false,message:'不支持此操作'});
      if(path==='/database'||path==='/database/'){
        res.writeHead(200,{'Content-Type':mime['.html'],'Cache-Control':'no-store','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});res.end(await readFile(new URL('../database.html',import.meta.url)));return;
      }
      const requestedPath=decodeURIComponent(path);
      let file=resolve(publicRoot,'.'+requestedPath);
      if((file!==publicRoot&&!file.startsWith(publicRoot+sep))||requestedPath.split('/').some(part=>part.startsWith('.')))return json(res,403,{ok:false,message:'此文件不对外提供'});
      if((await stat(file)).isDirectory())file=resolve(file,'index.html');
      file=await realpath(file);
      if(!file.startsWith(publicRoot+sep))return json(res,403,{ok:false,message:'此文件不对外提供'});
      res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(req.method==='HEAD'?undefined:await readFile(file));
    }catch(error){
      if(['ERR_MODULE_NOT_FOUND','MODULE_NOT_FOUND','ERR_UNKNOWN_FILE_EXTENSION'].includes(error?.code)){
        if(!res.headersSent)json(res,503,{ok:false,code:'ROOM_MODULE_UNAVAILABLE',message:'小屋功能暂不可用，请稍后再试'});
        else res.end();
        return;
      }
      if(error.retryAfter)res.setHeader('Retry-After',String(error.retryAfter));if(error.code==='POOL_ENQUEUELIMIT'||/Queue limit reached/.test(error.message)){error.status=503;error.message='存档服务繁忙，请稍后重试';}const missing=['ENOENT','ENOTDIR'].includes(error.code),denied=['EACCES','EPERM'].includes(error.code),database=error.code?.startsWith('ER_');if(!res.headersSent)json(res,error.status||(missing?404:denied?403:database?500:400),{ok:false,code:database?'DATABASE_ERROR':missing?'NOT_FOUND':denied?'FORBIDDEN':error.status&&error.code||'INVALID_REQUEST',message:missing?'没有找到这个页面或文件':denied?'此文件暂时无法读取':database?(req.method==='GET'||req.method==='HEAD'?'数据库读取失败，请稍后重试':'数据库保存未完成，本机改动仍保留'):error.message});else res.end();}finally{for(const release of releases.reverse())release();}
  });
  notices.attach(server,config.publicOrigin);
  server.requestTimeout=30000;server.headersTimeout=10000;server.keepAliveTimeout=5000;server.maxRequestsPerSocket=100;
  return {server,pool,repository,async close(){notices.close();await new Promise(resolve=>server.close(resolve));await maintenance?.close();await pool.end();}};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const config=await loadConfig(),app=await createAppServer(config),port=Number(process.env.PORT||config.httpPort||8899);
  app.server.listen(port,config.httpHost||'127.0.0.1',()=>console.log(`MySQL小屋已启动：${config.publicOrigin||'http://127.0.0.1:'+port}/?storage=mysql · 本机数据库目录：http://127.0.0.1:${port}/database`));
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{await app.close();process.exit(0);});
}
