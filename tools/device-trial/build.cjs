// Isolated trial packages. Never point a migration or a seed at a family database.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {prepareTextInputs} = require('./mobile/stage-text.cjs');
const root = path.resolve(__dirname,'../..');
const app = path.join(root,'uniapp-English');
const api = path.join(root,'backend-English');
const requireFile = file => {
  if (!fs.statSync(file, {throwIfNoEntry:false})?.isFile()) throw new Error('Missing build prerequisite: ' + file);
  return file;
};
const target=process.argv[2]||'all';
if(!['web','ios','all','android'].includes(target))throw Error('Use web, ios, android or all');
const android=['android','all'].includes(target);
if (+process.versions.node.split('.')[0] < 24) throw new Error('Use Node.js 24 or later. See README.md.');
if(android && process.platform!=='win32') throw new Error('Android packaging uses Windows build tools. Choose build:ios or build:web on this host.');
const python=process.platform==='win32'?'python':'python3';
const cli = requireFile(path.join(api,'node_modules/prisma/build/index.js'));
const uni = requireFile(path.join(app,'node_modules/@dcloudio/vite-plugin-uni/bin/uni.js'));
const compiler=requireFile(path.join(api,'node_modules/typescript/bin/tsc'));
function requireAndroid(){
 if(!process.env.ANDROID_HOME)throw Error('Android trial needs ANDROID_HOME.');
 requireFile(path.join(process.env.ANDROID_HOME,'platforms/android-35/android.jar'));
 requireFile(path.join(process.env.ANDROID_HOME,'build-tools/35.0.0/aapt2.exe'));
 requireFile(path.join(process.env.ANDROID_HOME,'build-tools/35.0.0/lib/apksigner.jar'));
}
if(target==='android')requireAndroid();
requireFile(path.join(__dirname,'node_modules/sql.js/dist/sql-wasm.wasm'));

// Every input is staged from source. Never depend on a live platform dist
// directory that another App build may be clearing or rewriting.
const dir = path.join(__dirname,'output');
fs.mkdirSync(dir,{ recursive:true });
const work = fs.mkdtempSync(path.join(dir,'trial-'));
const file = (...p) => path.join(work,...p);
console.log('Trial build directory:',work);
for (const name of ['temp','assets','build','checks','delivery']) fs.mkdirSync(file(name));
for (const name of ['base.cjs','seed.cjs','ios','android','mobile']) {
  fs.cpSync(path.join(__dirname,name),file(name),{recursive:true,filter:p=>!['.git','node_modules','__pycache__'].includes(path.basename(p))});
}
for (const dir of ['mobile','ios','android']) prepareTextInputs(file(dir));
// The staged scripts resolve the locked dependencies through their parent directory.
const learning = file('build','learning');
execFileSync(process.execPath,[compiler,'-p','tsconfig.build.json','--incremental','false','--outDir',learning],{cwd:api,stdio:'inherit',windowsHide:true});
for (const name of ['data/seed.js','data/pep-catalog.js','common/word.js'])requireFile(path.join(learning,name));
const {bundleRoom}=require(path.join(app,'scripts','room-assets.mjs'));
const room=file('build','room');
bundleRoom(room);
console.log('Verified isolated room assets',bundleRoom(room,true));
const db = file('build','fresh.db');
fs.writeFileSync(db,Buffer.alloc(0),{ flag:'wx' });
const env = { ...process.env, TEMP:file('temp'), TMP:file('temp'), TMPDIR:file('temp'),
  PRISMA_HIDE_UPDATE_MESSAGE:'true', DATABASE_URL:'file:' + db.split(path.sep).join('/'),
  WQ_PROJECT:root, WQ_TRIAL_WORK:work,
  WQ_TRIAL_SIGNING_DIR:path.resolve(process.env.WQ_TRIAL_SIGNING_DIR || path.join(__dirname,'signing')),
  CHOKIDAR_USEPOLLING:'true', PYTHONUTF8:'1', PRISMA_GENERATE_SKIP_AUTOINSTALL:'1',
};
for (const key of Object.keys(env)) {
  if (/^(?:VITE_|UNI_|BOOTSTRAP_ADMIN_|WECHAT_|PET_ROOM_|DATABASE_DIRECT_URL|AUTH_SECRET)/i.test(key)) delete env[key];
}
const run = (command,args,cwd=work) => execFileSync(command,args,{env,cwd,stdio:'inherit',windowsHide:true});
const node = (script,...args) => run(process.execPath,[script,...args]);
// Only the empty trial gets normalised migration copies. A Windows checkout
// otherwise bakes CRLF-specific checksums into its private SQLite snapshot.
const schemaDir=file('build','trial-schema');
const schemaFile=path.join(schemaDir,'schema.prisma');
fs.mkdirSync(schemaDir);
fs.copyFileSync(path.join(api,'prisma/schema.prisma'),schemaFile);
fs.cpSync(path.join(api,'prisma/migrations'),path.join(schemaDir,'migrations'),{recursive:true});
prepareTextInputs(schemaDir);
run(process.execPath,[cli,'migrate','deploy','--schema',schemaFile],api);
const schema = fs.readFileSync(schemaFile,'utf8');
const client = schema.replace(/provider\s*=\s*"prisma-client-js"/,
  'provider = "prisma-client-js"\n  output = "./pclient"\n  engineType = "client"');
if (schema===client) throw new Error('Prisma client declaration changed.');
fs.writeFileSync(file('build/schema.prisma'),client,{flag:'wx'});
run(process.execPath,[cli,'generate','--schema',file('build/schema.prisma')],api);
node('seed.cjs');
node('mobile/bundle.cjs');
node('mobile/assemble.cjs');
run(process.execPath,[uni,'build'],file('app-src/uniapp-English'));
node('app-src/uniapp-English/scripts/ensure-static.mjs','h5');
node('mobile/sync.cjs');
// Preserve successful independent outputs even if the other platform lacks its SDK.
const failures=[];
function product(platform,job){
  try{job();return true}
  catch(error){console.error('Unavailable trial product:',platform,error.message);failures.push(platform);return false}
}
if(target!=='android'){
  const web=product('web',()=>run(python,['-u','mobile/web-assets.py']));
  if(web && (target==='all'||target==='ios'))product('ios-source',()=>run(python,['-u','mobile/make-ios.py']));
}
if(android)product('android',()=>{requireAndroid();run(python,['-u','android/make.py'])});
const {createHash}=require('node:crypto');
const digest=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
let commit='unavailable',modified=null;
try{commit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',windowsHide:true}).trim()}catch{}
try{modified=!!execFileSync('git',['status','--porcelain','--untracked-files=normal'],{cwd:root,encoding:'utf8',windowsHide:true}).trim()}catch{}
const artifacts=fs.readdirSync(file('delivery'),{recursive:true}).filter(n=>/\.(apk|zip)$/.test(n)).map(name=>({
  name:name.split(path.sep).join('/'),bytes:fs.statSync(file('delivery',name)).size,sha256:digest(file('delivery',name))
}));
const trialVersion=fs.readFileSync(file('android/AndroidManifest.xml'),'utf8').match(/versionName="([^"]+)"/)[1];
fs.writeFileSync(file('delivery','build-info.json'),JSON.stringify({target,commit,modified,trialVersion,failures,
  catalog:JSON.parse(fs.readFileSync(file('build','snapshot.json'),'utf8')).catalog,
  courseManifest:digest(file('assets','static','course-packs','manifest.json')),artifacts},null,2),{flag:'wx'});
console.log('Trial products and build-info.json:',file('delivery'));
if(failures.length)throw Error('Missing trial products: '+failures.join(', '));
