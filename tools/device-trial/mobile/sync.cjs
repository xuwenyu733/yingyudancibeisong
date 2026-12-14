const {createHash} = require('node:crypto');
const fs=require('fs'),path=require('path');
const {rooted,local}=require('../base.cjs');
const source=local('app-src/uniapp-English/dist/build/h5');
if(!fs.existsSync(path.join(source,'index.html')))throw Error('H5 not built');
for(const f of ['assets','static','index.html'])fs.cpSync(path.join(source,f),local('assets/'+f),{recursive:true,force:true});
const voice=local('assets/api/pronunciation');
fs.mkdirSync(voice,{recursive:true});
const native=rooted('uniapp-English/dist/build/app/static/pronunciation');
const clips=new Set(Object.values(require(rooted('backend-English/src/pronunciation/media/index.json')))
  .flatMap(rows=>rows.map(([id])=>id)));
let n=0;
for(const shard of fs.readdirSync(native)) {
 for (const name of fs.readdirSync(path.join(native,shard))) {
  if(!/^[a-f0-9]{24}\.mp3$/.test(name))throw Error('invalid media path');
  const file=path.join(native,shard,name);
  if(!clips.delete(name.slice(0,-4)) || createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0,24)!==name.slice(0,-4))
    throw Error('Stale or invalid native audio: '+name);
  fs.copyFileSync(file,path.join(voice,name));
  n++;
 }
}
if(clips.size)throw Error('Native audio is out of date. Run build:app again.');
console.log(n,'clips ready');
const internal=local('assets/room');
fs.mkdirSync(internal,{recursive:true});
const apkRoom=rooted('uniapp-English/dist/build/app/hybrid/html/room');
for(const f of fs.readdirSync(apkRoom)){
 if(['bootstrap-app.js','bootstrap.js','index.html','register-worker.js','sw.js','worker.js','manifest.json','room-manifest.json'].includes(f))continue;
 fs.cpSync(path.join(apkRoom,f),path.join(internal,f),{recursive:true,force:true});
}
const template=fs.readFileSync(path.join(apkRoom,'index.html'),'utf-8').replace(/<script src="\.\/vendor\/uni.webview.1.5.8.js"><\/script>/,'').replace('./bootstrap-app.js','./on-device.js');
fs.writeFileSync(path.join(internal,'index.html'),template);

require('./room-adapt.cjs');
