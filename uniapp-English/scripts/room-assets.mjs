import { readdirSync, lstatSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const scripts = dirname(fileURLToPath(import.meta.url));
const root = resolve(scripts,'../../pet-house/source-connected');
// Git can check the same source out with CRLF or LF. Produce exactly the
// same text bytes on Windows and CI, while treating all media as opaque.
function assetBytes(key, source) {
  const bytes = readFileSync(source);
  if (!/\.(?:js|mjs|css|html|json|txt)$|\/UNI-WEBVIEW-LICENSE$/.test(key) || !bytes.includes('\r\n')) return bytes;
  return Buffer.from(bytes.toString('utf8').replaceAll('\r\n','\n'));
}
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export function roomAssets() {
  const files = new Map();
  function collect(directory, prefix = '') {
    if (!lstatSync(directory).isDirectory()) throw new Error('小屋资源目录无效');
    for (const ent of readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
      if (ent.name.startsWith('.')) continue;
      const path = join(directory,ent.name);
      const key = prefix + ent.name;
      if (ent.isSymbolicLink()) throw new Error('内置小屋不允许软链接 '+key);
      if (ent.isDirectory() && (prefix || ['assets','characters','vendor'].includes(key))) collect(path,key+'/');
      if (ent.isFile() && (prefix || (/\.(?:js|mjs|css)$/.test(key) && key!=='serve-demo.mjs'))) files.set(key,path);
    }
  }
  collect(root);
  files.set('index.html',join(scripts,'room-app.template.html'));
  files.set('host-mobile.css',join(scripts,'host-mobile.css'));
  files.set('bootstrap-app.js',join(scripts,'bootstrap-app.template.js'));
  for (const key of ['room.js','room-access.mjs','vendor/three/three.module.js','protected-entry.js']) {
    if (!files.has(key)) throw new Error('内置小屋缺少 '+key);
  }
  return files;
}

export function bundleRoom(target, verifyOnly=false) {
  const files = roomAssets();
  const manifest = {version:JSON.parse(readFileSync(join(root,'package.json'),'utf8')).version, files:{}};
  const ensure = dir => {
    mkdirSync(dir,{recursive:true});
    if (!lstatSync(dir).isDirectory()) throw new Error('内置小屋输出目录无效');
  };
  if (!verifyOnly) ensure(target);
  for (const [key,source] of files) {
    const output=join(target,key);
    const bytes = assetBytes(key,source);
    if (!verifyOnly) {
      ensure(dirname(output));
      if (lstatSync(output,{throwIfNoEntry:false})?.isSymbolicLink()) throw new Error('输出文件不能是软链接');
      writeFileSync(output,bytes);
    }
    manifest.files[key]=digest(bytes);
    if (!lstatSync(output).isFile() || digest(readFileSync(output))!==manifest.files[key]) throw new Error('App 小屋与主源码不一致 '+key);
  }
  const text=JSON.stringify(manifest,null,2)+'\n';
  const index=join(target,'room-assets.json');
  if (lstatSync(index,{throwIfNoEntry:false})?.isSymbolicLink()) throw new Error('资源指纹文件不能是软链接');
  if (!verifyOnly) writeFileSync(index,text);
  else if (JSON.parse(readFileSync(index,'utf8')).version!==manifest.version || readFileSync(index,'utf8')!==text) throw new Error('App 小屋资源指纹不匹配');
  return files.size;
}
