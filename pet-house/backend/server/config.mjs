import {createPublicKey} from 'node:crypto';
import {readFile,access} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const backendRoot=fileURLToPath(new URL('../',import.meta.url));
async function exists(file){try{await access(file);return true;}catch(error){if(error.code==='ENOENT')return false;throw error;}}
// Only trust a key provisioned by the database owner. Never request a key
// from the unauthenticated network connection during the first login.
export async function databaseIdentity(file) {
 if(!file)return {};
 try{
  // MySQL-generated PEM files may have a single trailing NUL after the newline.
  const pem=(await readFile(file,'utf8')).replace(/\0$/,'').trim();
  if(!/^-----BEGIN (?:RSA )?PUBLIC KEY-----[a-zA-Z0-9+/=\s]+-----END (?:RSA )?PUBLIC KEY-----$/.test(pem) ||
     pem.includes('PRIVATE KEY') || createPublicKey(pem).asymmetricKeyType!=='rsa')throw new Error();
  return {serverPublicKey:pem};
 }catch{throw new Error('请检查受信任的 MySQL 服务器公钥文件。');}
}

export async function loadConfig({env=process.env,admin=false,configFile,defaultDirectory=backendRoot}={}){
  const prefix=admin?'PET_ROOM_MYSQL_ADMIN':'PET_ROOM_MYSQL';
  let selected=configFile||env[prefix+'_CONFIG'];
  if(admin&&!selected)throw new Error('首次建库请显式设置 PET_ROOM_MYSQL_ADMIN_CONFIG（管理员配置）；日常启动只使用应用账户，不会自动提权');
  if(!selected){const app=resolve(defaultDirectory,'app.local.json');selected=await exists(app)?app:resolve(defaultDirectory,'mysql.local.json');}
  const file=resolve(selected);
  let config;
  try{config=JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));}
  catch(error){throw new Error(error.code==='ENOENT'?'未找到数据库配置，请先配置 backend/mysql.local.json 或设置 '+prefix+'_CONFIG':'数据库配置无法读取，请检查文件权限及 JSON 格式');}
  if(config.database!=='pet_room')throw new Error('此安装器只操作 pet_room 数据库');
  if(!['127.0.0.1','localhost'].includes(config.host)&&env.PET_ROOM_ALLOW_REMOTE_DB!=='1')throw new Error('本机数据库连接只允许 localhost；容器数据库需显式设置 PET_ROOM_ALLOW_REMOTE_DB=1');
  let password=config.password;
  if(env[prefix+'_PASSWORD_FILE']){
    try{password=(await readFile(resolve(dirname(file),env[prefix+'_PASSWORD_FILE']),'utf8')).replace(/\r?\n$/,'');}
    catch{throw new Error(prefix+'_PASSWORD_FILE 指定的本机口令文件无法读取');}
  }
  if(Object.hasOwn(env,prefix+'_PASSWORD'))password=env[prefix+'_PASSWORD'];
  if(typeof password!=='string'||!password.length)throw new Error('未提供数据库口令，请设置 '+prefix+'_PASSWORD 或 '+prefix+'_PASSWORD_FILE；口令无需写入分发配置');
  const publicOrigin=env.PET_ROOM_PUBLIC_ORIGIN||config.publicOrigin||'';
  if(publicOrigin){let parsed;try{parsed=new URL(publicOrigin);}catch{throw new Error('服务器公网地址无效');}if(parsed.origin!==publicOrigin||!['http:','https:'].includes(parsed.protocol))throw new Error('服务器公网地址需要完整的http/https源地址，不带路径');}
  const keyFile=env[prefix+'_PUBLIC_KEY_FILE']||env.PET_ROOM_MYSQL_PUBLIC_KEY_FILE||config.serverPublicKeyFile;
  const identity=await databaseIdentity(keyFile?resolve(dirname(file),keyFile):undefined);
  const loaded={...config,...identity,password,publicOrigin,lifeEnabled:config.lifeEnabled!==false,roomAccessEnabled:config.roomAccessEnabled!==false,learningApi:env.PET_ROOM_LEARNING_API||config.learningApi||'http://127.0.0.1:3010/api',designCodesEnabled:config.designCodesEnabled!==false,socialEnabled:env.PET_ROOM_SOCIAL==='0'?false:config.socialEnabled===true||env.PET_ROOM_SOCIAL==='1'||config.socialEnabled!==false,trustProxy:env.PET_ROOM_TRUST_PROXY==='1'||config.trustProxy===true,httpHost:env.PET_ROOM_HTTP_HOST||config.httpHost||'127.0.0.1',sourceRoot:resolve(dirname(file),config.sourceRoot||'../source-connected'),configFile:file};
  // Keep the original API identifier for an existing database when changing the network URL.
  loaded.learningWebOrigin=env.PET_ROOM_LEARNING_WEB_ORIGIN||config.learningWebOrigin;
  loaded.mobileWebOrigin=env.PET_ROOM_MOBILE_WEB_ORIGIN||config.mobileWebOrigin;
  learningHosts(loaded);
  loaded.learningIdentityNamespace=env.PET_ROOM_LEARNING_IDENTITY_NAMESPACE||config.learningIdentityNamespace||'http://127.0.0.1:3010/api';
  if(typeof loaded.learningIdentityNamespace!=='string'||loaded.learningIdentityNamespace.length>256)throw new Error('学习身份命名空间无效');
  if(!admin)assertSafeExposure(loaded);return loaded;
}
const loopback = new Set(['localhost','127.0.0.1','::1','[::1]']);
export function learningHosts(config) {
 const external = !loopback.has(config.httpHost||'127.0.0.1') ||
   !!(config.publicOrigin && !loopback.has(new URL(config.publicOrigin).hostname));
 const defaults = external ? [] :
   ['http://127.0.0.1:5173','http://localhost:5173','http://127.0.0.1:5174','http://localhost:5174','null'];
 const entries = config.roomHostOrigins ?? defaults;
 if(!Array.isArray(entries))throw Error('小屋网页来源须为站点列表');
 const origins = new Set();
 for(const entry of [...entries,config.learningWebOrigin,config.mobileWebOrigin]) {
   if(entry===undefined||entry==='')continue;
   if(entry==='null' && entries.includes(entry) && !external){origins.add(entry);continue;}
   let parsed;
   try { parsed=new URL(entry); } catch { throw Error('学习站点地址无效'); }
   if(parsed.origin!==entry||!['https:','http:'].includes(parsed.protocol)||
      parsed.host.includes('*')||external&&(parsed.protocol!=='https:'||loopback.has(parsed.hostname))) {
     throw Error('学习站点请填写准确的 HTTPS 来源，不要包含路径、通配符或本机地址。');
   }
   origins.add(parsed.origin);
 }
 return { origins, external };
}
export function assertSafeExposure(config){
 const local=new Set(['127.0.0.1','localhost','::1','[::1]']);
 const exposed=!local.has(config.httpHost||'127.0.0.1')||(config.publicOrigin&&!local.has(new URL(config.publicOrigin).hostname));
 if(exposed&&(config.socialEnabled!==true||config.roomAccessEnabled!==true))throw new Error('对外开放仓鼠屋必须启用账号鉴权与学习身份核验；无鉴权调试仅允许本机回环地址');
}
export function connectionOptions(config){return {...(config.serverPublicKey?{serverPublicKey:config.serverPublicKey}:{}),host:config.host,port:config.port||3306,user:config.user,password:config.password,database:config.database,charset:'utf8mb4',timezone:'Z',decimalNumbers:true,connectionLimit:4,waitForConnections:true,queueLimit:32,connectTimeout:10000,multipleStatements:false};}
