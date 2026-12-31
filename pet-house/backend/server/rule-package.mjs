import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { readFile, lstat, mkdir, writeFile } from 'node:fs/promises';

// Server logic is loaded only from the application release, never from a
// directory selected for public HTTP files. Plain source runs use this checkout.
const source = fileURLToPath(new URL('../../source-connected/',import.meta.url));
const packaged = fileURLToPath(new URL('./rules/',import.meta.url));
const roots = ['estate-state','economy','profile','gift-catalog','room-world','companion-state',
  'life-catalog','life-engine','room-adventures','design-plan','growth','pet-boundary'].map(name=>name+'.mjs').concat('layout.js');

async function graph(directory) {
  const todo = new Set(roots), result = new Map();
  for (const file of todo) {
    const path = join(directory,file);
    if (!(await lstat(path)).isFile()) throw Error('小屋规则文件无效 ' + file);
    const bytes = await readFile(path);
    result.set(file,bytes);
    const imports = bytes.toString('utf8').matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)['"]([^'"]+)['"]/g);
    for (const [,specifier] of imports) {
      if (!/^\.\/[a-z0-9-]+\.m?js$/.test(specifier)) throw Error('小屋规则依赖未列入清单 ' + file);
      todo.add(specifier.slice(2));
    }
  }
  return result;
}
function hashes(files) {
  return JSON.stringify(Object.fromEntries([...files].sort(([a],[b])=>a<b?-1:a>b?1:0)
    .map(([file,bytes])=>[file,createHash('sha256').update(bytes).digest('hex')])),null,2)+'\n';
}

export async function buildRules(target=packaged) {
  const files=await graph(source);
  await mkdir(target,{recursive:true});
  if (!(await lstat(target)).isDirectory()) throw Error('小屋规则目录无效');
  for (const [file,bytes] of [...files, ['manifest.json',hashes(files)]]) {
    const path=join(target,file);
    const prior=await lstat(path).catch(error=>{if(error.code!=='ENOENT') throw error;});
    if (prior && !prior.isFile()) throw Error('小屋规则目标无效');
    await writeFile(path,bytes);
  }
  await resolveRuleRoot(target);
  return files.size;
}

// Report only module names discovered by the restricted graph. Do not print a
// filesystem path or arbitrary keys from a damaged manifest.
function drift(actual,expected) {
  try{
    const wanted=JSON.parse(expected);
    const files=Object.entries(JSON.parse(actual)).filter(([file,digest])=>wanted[file]!==digest);
    return files.length?'（'+files.slice(0,4).map(([file])=>file).join('、')+'）':'';
  }catch{return '';}
}
export async function resolveRuleRoot(target=packaged) {
  const folder=await lstat(target).catch(error=>{if(error.code!=='ENOENT') throw error;});
  if (!folder && target===packaged) return resolve(source);
  if (!folder?.isDirectory()) throw Error('未找到小屋规则包');
  const digest=hashes(await graph(target));
  const manifest=await readFile(join(target,'manifest.json'),'utf8');
  if (digest!==manifest) throw Error('小屋规则包不完整，请重新构建'+drift(digest,manifest));
  // When shipping the website and server together, disallow stale rules.
  const primary=await lstat(source).catch(error=>{if(error.code!=='ENOENT')throw error;});
  if(primary){
    const current=hashes(await graph(source));
    if(digest!==current)throw Error('小屋规则与本次版本不同，请重新构建'+drift(current,digest));
  }
  return resolve(target);
}
