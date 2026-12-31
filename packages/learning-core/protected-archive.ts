// Passwords never leave this device. Only decrypted, schema-checked study
// records can be selected for the existing authenticated migration endpoint.
export const sealedFormat='wordquest.secure.v2';
const context='wordquest.secure.v2:review';
function engine() {
  if (!globalThis.crypto?.subtle) throw Error('请使用支持安全连接的浏览器或新版应用。');
  return globalThis.crypto;
}
function encode(bytes: Uint8Array) {
  let s='';
  for(let i=0;i<bytes.length;i+=4096) s+=String.fromCharCode(...bytes.subarray(i,i+4096));
  return btoa(s);
}
function decode(value:unknown) {
  if (typeof value!=='string'||value.length>135000||!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw Error('学习文件格式有误。');
  return Uint8Array.from(atob(value),s=>s.charCodeAt(0));
}
async function archiveKey(password:string,salt:Uint8Array<ArrayBuffer>,purpose:'encrypt'|'decrypt') {
  if(password.length<10 || password.length>128 || password.trim().length<10) throw Error('请使用 10 至 128 位独立迁移口令。');
  const subtle=engine().subtle;
  const input=await subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveKey']);
  return subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},input,
    { name:'AES-GCM',length:256 },false,[purpose]);
}
export async function sealArchive(record:{format:string},password:string) {
  if(record.format!=='wordquest.review.v1' && record.format!=='wordquest.review.v2') throw Error('不支持的学习文件。');
  const random=engine(),salt=random.getRandomValues(new Uint8Array(16)),iv=random.getRandomValues(new Uint8Array(12));
  const payload=new TextEncoder().encode(JSON.stringify(record));
  if(payload.length>100000) throw Error('学习文件太大。');
  const key=await archiveKey(password,salt,'encrypt');
  const ciphertext=await random.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(context)},key,payload);
  return {format:sealedFormat,salt:encode(salt),iv:encode(iv),data:encode(new Uint8Array(ciphertext))};
}
export async function unsealArchive(text:string,password:string):Promise<string> {
  if(text.length>136000) throw Error('学习文件太大。');
  const env=JSON.parse(text) as Record<string,unknown>;
  if(!env || env.format!==sealedFormat || Object.keys(env).length!==4) throw Error('学习文件格式有误。');
  const iv=decode(env.iv),salt=decode(env.salt),data=decode(env.data);
  if(iv.length!==12||salt.length!==16||data.length<17||data.length>100016) throw Error('学习文件格式有误。');
  const key=await archiveKey(password,salt,'decrypt');
  const result=await engine().subtle.decrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(context)},key,data);
  return new TextDecoder('utf-8',{fatal:true}).decode(result);
}
