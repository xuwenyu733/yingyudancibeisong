const fs=require('fs'),path=require('path');
const {rooted,local}=require('../base.cjs');
const source=local('app-src/uniapp-English/dist/build/h5');
if(!fs.existsSync(path.join(source,'index.html')))throw Error('H5 not built');
for(const f of ['assets','static','index.html'])fs.cpSync(path.join(source,f),local('assets/'+f),{recursive:true,force:true});
const voice=local('assets/api/pronunciation');
fs.mkdirSync(voice,{recursive:true});
const {recordings}=require(rooted('packages/offline-audio/recordings.mjs'));
let n=0;
for(const [id,bytes] of recordings(rooted('backend-English/src/pronunciation/media'))){
  if(!/^[a-f0-9]{24}$/.test(id))throw Error('Invalid recording id');
  // The shared reader verifies the file digest. Reject duplicates instead
  // of inheriting a file left by a different build.
  fs.writeFileSync(path.join(voice,id+'.mp3'),bytes,{flag:'wx'});
  n++;
}
if(!n)throw Error('No audio resources');
console.log(n,'clips ready');
const internal=local('assets/room');
fs.mkdirSync(internal,{recursive:true});
const apkRoom=local('build/room');
for(const f of fs.readdirSync(apkRoom)){
 if(['bootstrap-app.js','bootstrap.js','index.html','register-worker.js','sw.js','worker.js','manifest.json','room-manifest.json'].includes(f))continue;
 fs.cpSync(path.join(apkRoom,f),path.join(internal,f),{recursive:true,force:true});
}
const template=fs.readFileSync(path.join(apkRoom,'index.html'),'utf-8').replace(/<script src="\.\/vendor\/uni.webview.1.5.8.js"><\/script>/,'').replace('./bootstrap-app.js','./on-device.js');
fs.writeFileSync(path.join(internal,'index.html'),template);

require('./room-adapt.cjs');
