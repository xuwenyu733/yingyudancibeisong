// Windows-only local test package. Never point a migration or a seed at a family database.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname,'../..');
const app = path.join(root,'uniapp-English');
const api = path.join(root,'backend-English');
const requireFile = file => {
  if (!fs.statSync(file, {throwIfNoEntry:false})?.isFile()) throw new Error('Missing build prerequisite: ' + file);
  return file;
};
if (process.platform !== 'win32' || !process.env.ANDROID_HOME || +process.versions.node.split('.')[0] < 24) {
  throw new Error('Use Windows, Node.js 24 or later, and set ANDROID_HOME. See README.md.');
}
const cli = requireFile(path.join(api,'node_modules/prisma/build/index.js'));
const uni = requireFile(path.join(app,'node_modules/@dcloudio/vite-plugin-uni/bin/uni.js'));
for (const file of ['dist/data/seed.js','dist/data/pep-catalog.js','dist/common/word.js']) requireFile(path.join(api,file));
for (const file of ['hybrid/html/room/index.html','hybrid/html/room/room.js']) requireFile(path.join(app,'dist/build/app',file));
requireFile(path.join(process.env.ANDROID_HOME,'platforms/android-35/android.jar'));
requireFile(path.join(process.env.ANDROID_HOME,'build-tools/35.0.0/aapt2.exe'));
requireFile(path.join(process.env.ANDROID_HOME,'build-tools/35.0.0/lib/apksigner.jar'));
requireFile(path.join(__dirname,'node_modules/sql.js/dist/sql-wasm.wasm'));

// Refuse a stale app shell before creating a database or touching signing material.
execFileSync(process.execPath,[path.join(app,'scripts/sync-room.mjs'),'--verify'],{
  cwd:app,stdio:'inherit',windowsHide:true,
});
const dir = path.join(__dirname,'output');
fs.mkdirSync(dir,{ recursive:true });
const work = fs.mkdtempSync(path.join(dir,'trial-'));
const file = (...p) => path.join(work,...p);
console.log('Trial build directory:',work);
for (const name of ['temp','assets','build','checks','delivery']) fs.mkdirSync(file(name));
for (const name of ['base.cjs','seed.cjs','ios','android','mobile']) {
  fs.cpSync(path.join(__dirname,name),file(name),{recursive:true,filter:p=>!['.git','node_modules','__pycache__'].includes(path.basename(p))});
}
// The staged scripts resolve the locked dependencies through their parent directory.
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
run(process.execPath,[cli,'migrate','deploy','--schema','prisma/schema.prisma'],api);
const schema = fs.readFileSync(path.join(api,'prisma/schema.prisma'),'utf8');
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
for (const script of ['android/make.py','mobile/web-assets.py','mobile/make-ios.py']) {
  run('python',['-u',script]);
}
console.log('Completed Android APK, mobile web and unsigned Xcode source:',file('delivery'));
