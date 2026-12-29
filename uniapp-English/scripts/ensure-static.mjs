// The uni-app copy watcher can miss files on a busy Windows host without
// making the build fail. Check after the bundler exits, before packaging.
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(import.meta.url);
const app = resolve(dirname(script), '..');
const stat = path => lstatSync(path, { throwIfNoEntry: false });

export function ensureStaticAssets(source, output) {
  let total = 0;
  let restored = 0;
  function walk(from, to) {
    if (!stat(from)?.isDirectory()) throw new Error('Invalid static source: ' + from);
    if (!stat(to)) mkdirSync(to);
    if (!stat(to).isDirectory()) throw new Error('Invalid static output: ' + to);
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      const src = join(from, entry.name);
      const dst = join(to, entry.name);
      if (entry.isDirectory()) {
        walk(src, dst);
        continue;
      }
      if (!entry.isFile() || entry.name.startsWith('.') || !/\.(png|jpe?g|webp|svg|mp3|json)$/i.test(entry.name)) {
        throw new Error('Unexpected static input: ' + src);
      }
      const bytes = readFileSync(src);
      if (!bytes.length) throw new Error('Empty static input: ' + src);
      if (!stat(dst)) {
        writeFileSync(dst, bytes, { flag: 'wx' });
        restored++;
      }
      if (!stat(dst).isFile() || !readFileSync(dst).equals(bytes)) {
        throw new Error('Static output differs from the source: ' + dst);
      }
      total++;
    }
  }
  walk(source, output);
  // Keep the generated app voice library under its own manifest verifier.
  function checkExtra(from,to,top=false){
    for(const entry of readdirSync(to,{withFileTypes:true})){
      if(top && entry.name==='pronunciation' && entry.isDirectory() && process.argv[2]==='app')continue;
      const input=join(from,entry.name),file=join(to,entry.name);
      if(!stat(input)) throw new Error('Unexpected stale static asset: '+file+'; rebuild into a clean output directory');
      if(entry.isDirectory())checkExtra(input,file);
    }
  }
  checkExtra(source,output,true);
  if (!total) throw new Error('No static assets found');
  return { total, restored };
}

if (process.argv[1] && resolve(process.argv[1]) === script) {
  const platform = process.argv[2];
  if (!['h5', 'mp-weixin', 'app'].includes(platform)) throw new Error('Unknown build target');
  const folder = join(app, 'dist', 'build', platform);
  if (!stat(folder)?.isDirectory()) throw new Error('Missing build output: ' + platform);
  const result = ensureStaticAssets(join(app, 'src', 'static'), join(folder, 'static'));
  console.log('Static assets verified', platform, result.total, 'restored', result.restored);
}
