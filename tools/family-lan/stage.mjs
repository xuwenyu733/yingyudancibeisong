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
    } else if (/^(?:site\.webmanifest|[\w-]+\.(?:js|mjs|css)|(?:assets|characters|frameworks|vendor)\/.+)$/.test(name)) {
      if (!basename(name).includes('.test.')) await emit('room/'+name,source);
    }
  }
}
for (const name of ['index.html','course-worker.js','room/index.html','room/bootstrap.js','room/room-access.mjs']) {
  if(!files[name]) throw Error('资源不完整 '+name);
}
await writeFile(join(out,'manifest.local.json'),JSON.stringify({version,files},null,2));
console.log('家庭联调资源',Object.keys(files).length,'项。');
