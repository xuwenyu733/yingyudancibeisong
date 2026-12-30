const {root,server,local}=require('../base.cjs');
const esbuild=require('esbuild');
const fs=require('node:fs');
const path=require('node:path');
const snapshotPlan=require('./snapshot-plan.cjs');
fs.writeFileSync(local('build/snapshot.json'),JSON.stringify(snapshotPlan(
  path.join(root,'backend-English'),local('build/learning')
)));
const p=local('build/pclient/wasm.js');
let client=fs.readFileSync(p,'utf-8').replace(/const loader = \(await import\('#wasm-compiler-loader'\)\).default[\s\S]*?return compiler/,"return await globalThis.studyCompiler");
// Prisma stores the generated client's full Windows paths as JSON literals.
// The browser uses in-memory storage and never needs a builder's location.
for (const name of ['pclient','schema.prisma']) {
  const absolute = local('build/' + name);
  for (const value of new Set([absolute, absolute.split(path.sep).join('/')])) {
    client = client.replaceAll(JSON.stringify(value), JSON.stringify('./' + name));
  }
}
if (!client.includes('return await globalThis.studyCompiler')) throw Error('Check the Prisma WebAssembly adapter for this version.');
fs.writeFileSync(local('build/pclient/local.js'),client);
for (const [src,dest] of [['build/pclient/query_compiler_bg.wasm','query.wasm'],['node_modules/sql.js/dist/sql-wasm.wasm','engine.wasm']])fs.copyFileSync(src.startsWith('node_modules/') ? require.resolve(src.slice('node_modules/'.length)) : local(src),local('assets/'+dest));
let dto=fs.readFileSync(server('study/dto/context-evidence.dto.ts'),'utf-8');
fs.writeFileSync(local('build/lesson-constants.ts'),dto.slice(dto.indexOf('export const ROOM_LESSON_STEPS'),dto.indexOf('class ContextStepDto')));
const serviceModules={'@nestjs/common':'runtime.js','crypto':'runtime.js','better-sqlite3':'driver.js','@prisma/client':'../build/pclient/local.js','../admin/password':'runtime.js','./dto/context-evidence.dto':'../build/lesson-constants.ts'};
const plug={name:'phone',setup(build){
  build.onResolve({filter:/^\.\/ledger-read$/},()=>({path:local('mobile/driver.js')}));
  build.onResolve({filter:/^svc\//},a=>({path:server(a.path.slice(4)+'.ts')}));
  build.onResolve({filter:/.*/},a=>{
    if(Object.hasOwn(serviceModules,a.path))return {path:path.resolve(__dirname,serviceModules[a.path])};
    if(['fs','node:fs','node:path','path','crypto','node:crypto'].includes(a.path)&&a.importer.includes('sql-wasm'))return {path:local('mobile/runtime.js')};
  });
}};
esbuild.build({entryPoints:[local('mobile/work.js')],nodePaths:[local('node_modules')],bundle:true,minify:true,platform:'browser',format:'iife',loader:{'.db':'binary','.wasm':'binary'},target:['chrome101','safari16.4'],legalComments:'eof',tsconfigRaw:{compilerOptions:{experimentalDecorators:true,useDefineForClassFields:false}},inject:[local('mobile/globals.js')],define:{'process.env.NODE_ENV':'"production"','process.env.DATABASE_URL':'"file:learning.db"','process.env.BOOTSTRAP_ADMIN_USERNAME':'undefined','process.env.BOOTSTRAP_ADMIN_PASSWORD':'undefined','global':'globalThis'},plugins:[plug],outfile:local('assets/offline-study.js'),metafile:true}).then(r=>{
  const script = fs.readFileSync(local('assets/offline-study.js'),'utf8');
  for (const dir of [root,local('')]) {
    if ([dir,dir.split(path.sep).join('/'),JSON.stringify(dir).slice(1,-1)].some(v=>script.includes(v))) {
      throw Error('Unexpected local path in the packaged learning worker.');
    }
  }
  console.log('Bundled',Object.keys(r.metafile.inputs).length,'files');fs.writeFileSync(local('checks/worker-modules.json'),JSON.stringify(Object.keys(r.metafile.inputs),null,2))}).catch(error=>{console.error(error.message);process.exitCode=1;});
