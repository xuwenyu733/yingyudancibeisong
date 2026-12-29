import { fileURLToPath } from 'node:url';
import { basename, dirname, join, resolve } from 'node:path';
import { readdir, stat, mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const h5 = resolve(process.argv[2] || join(root,'uniapp-English/dist/build/h5'));
if (!process.argv[3]) throw Error('请选择新的独立输出目录。');
const out = resolve(process.argv[3]);
const room = join(root,'pet-house/source-connected');
const html = await readFile(join(h5,'index.html'),'utf8');
if (!html.includes('name="wq-family-paired"')) throw Error('请先使用 VITE_PAIRED_LAN=1 构建独立手机网页。');
const version = 'family-lan/1';
// Resolve the same local entry files a browser requests, before creating output.
const shellRefs = [];
for (const match of html.matchAll(/<(script|link)\b([^>]*)>/gi)) {
  const attrs=match[2],ref=/(?:^|\s)(?:src|href)\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
  if(!ref||/^(?:https?:|data:|#|\/\/)/i.test(ref))continue;
  const url=new URL(ref,'https://mobile.invalid/');
  const path=decodeURIComponent(url.pathname).slice(1);
  if(url.origin!=='https://mobile.invalid'||! /^(assets|static)\//.test(path)||path.includes('\\')||path.split('/').some(v=>v.startsWith('.')))throw Error('联调首页资源路径不受支持');
  if(!(await stat(join(h5,path)).catch(()=>null))?.isFile())throw Error('联调首页缺少文件 '+path);
  shellRefs.push(path);
}
if(!shellRefs.some(k=>/\.m?js$/.test(k)))throw Error('联调首页未找到学习主程序。');
await mkdir(dirname(out), {recursive:true});
await mkdir(out); // Never write on top of a previous release.
const files = {};
async function emit(file, source, content) {
  const target = join(out,file);
  await mkdir(dirname(target),{recursive:true});
  if (content) await writeFile(target,content);
  else await copyFile(source,target);
  const data = await readFile(target);
  files[file.replaceAll('\\','/')] = createHash('sha256').update(data).digest('hex');
}
for (const base of [h5,room]) {
  for(const raw of await readdir(base,{recursive:true})) {
    const name=raw.replaceAll('\\','/');
    if (name.split('/').some(part=>part.startsWith('.')) || /(?:^|\/)node_modules\//.test(name)) continue;
    if (!/\.(?:m?js|html|css|json|webmanifest|png|svg|jpe?g|webp|mp3|wasm|woff2?|ttf|avif|bin|glb|ico)$/i.test(name)) continue;
    const source=join(base,raw);
    if (!(await stat(source)).isFile()) continue;
    if (base===h5) {
      if (/^(?:index\.html|course-worker\.js|assets\/.+|static\/.+)$/.test(name)) await emit(name,source);
    } else if (name==='index.html') {
      const doc=await readFile(source,'utf8');
      await emit('room/index.html',source,doc.replace('</head>','<meta name="wq-family-paired" content="1"></head>'));
    } else if(name==='site.webmanifest'){
      const info=JSON.parse(await readFile(source,'utf8'));
      await emit('room/'+name,source,JSON.stringify({...info,description:'家庭联机小屋需要连接家庭电脑。已准备的课程可在学习页离线练习。',start_url:'/',scope:'/',orientation:'any'}));
    } else if (/^(?:site\.webmanifest|[\w-]+\.(?:js|mjs|css)|(?:assets|characters|frameworks|vendor)\/.+)$/.test(name)) {
      if (!basename(name).includes('.test.')) await emit('room/'+name,source);
    }
  }
}
for (const name of [...shellRefs,'index.html','course-worker.js','room/index.html','room/bootstrap.js','room/room-access.mjs']) {
  if(!files[name]) throw Error('资源不完整 '+name);
}
await writeFile(join(out,'manifest.local.json'),JSON.stringify({version,files},null,2));
console.log('家庭联调资源',Object.keys(files).length,'项。');
