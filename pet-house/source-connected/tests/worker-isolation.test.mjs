import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
test('service worker upgrades keep other applications and room editions cached',async()=>{
 const script=await readFile(new URL('../sw.js',import.meta.url),'utf8');
 const prefix=/const CACHE = '([^']+)'/.exec(script)[1];
 for(const path of ['/','/editions/current/']){
   const handlers={},removed=[];
   const suffix=path==='/'?'':'@'+path,current=prefix+suffix,old='pet-room-vOLD'+suffix;
   const other=path==='/'?'pet-room-vOLD@/editions/current/':'pet-room-vOLD';
   vm.runInNewContext(script,{
     URL,
     self:{registration:{scope:'http://localhost'+path},addEventListener:(k,f)=>handlers[k]=f,clients:{claim:async()=>{}},location:{origin:'http://localhost'}},
     caches:{keys:async()=>['learning-offline-cache',old,other,'pet-room-vOLD@/editions/previous/',current],delete:async name=>removed.push(name)},
   });
   let done;
   handlers.activate({waitUntil:promise=>done=promise});
   await done;
   assert.deepEqual(removed,[old]);
 }
});
test('the entry page defers room styles and external worker registration',async()=>{
 const [html,bootstrap,entry]=await Promise.all(['index.html','bootstrap.js','protected-entry.js'].map(file=>readFile(new URL('../'+file,import.meta.url),'utf8')));
 const [presentation]=html.match(/<template id="room-presentation">[\s\S]*?<\/template>/)||[];
 assert.ok(presentation?.includes('./room.css'));
 const shell=html.replace(presentation,'');
 assert.match(shell,/<link rel="stylesheet" href="\.\/room-access\.css">/);
 assert.equal(shell.match(/<link rel="stylesheet"/g)?.length,1);
 assert.doesNotMatch(html,/<script[^>]*register-worker\.js/);
 assert.doesNotMatch(html,/<script(?![^>]*\bsrc=)[^>]*>\s*\S/);
 assert.match(bootstrap,/import\('\.\/register-worker\.js'\)/);
 const verification=entry.indexOf('await connectRoomAccess');
 assert.ok(verification>=0);
 assert.doesNotMatch(entry.slice(0,verification),/demo-app|economy-client|life-ui|visitor-ui|prepareRoomPage\?\./);
 assert.match(entry.slice(verification),/import\('\.\/demo-app\.js'\)/);
});
