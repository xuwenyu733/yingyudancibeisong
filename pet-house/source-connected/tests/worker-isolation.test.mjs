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

test('an upgraded room opens the live entry and uses only the unscoped index as offline fallback',async()=>{
  const [html,source]=await Promise.all(['index.html','sw.js'].map(name=>readFile(new URL('../'+name,import.meta.url),'utf8')));
  const revision=/quality-(\d+)'/.exec(source)[1];
  assert.ok(html.includes('&amp;shell='+revision+'"'));
  const script = /src="(\.\/bootstrap\.js\?[^"]+)"/.exec(html)?.[1].replaceAll('&amp;', '&');
  assert.ok(script && source.includes("'" + script + "'"), 'precache and rendered entry must use the same module URL');
  const handlers={},origin='https://room.example',puts=[],matches=[];
  let online=true;
  const cache={
    put:async(name,value)=>puts.push([name,await value.text()]),
    match:async name=>{matches.push(name);return new Response('offline shell');},
  };
  vm.runInNewContext(source,{
    URL,self:{registration:{scope:origin+'/room/'},location:{origin},addEventListener:(key,f)=>handlers[key]=f},
    caches:{open:async()=>cache},fetch:async()=>{if(!online)throw Error('offline');return new Response('new shell',{headers:{'content-type':'text/html'}});},
  });
  const load=async()=>{
    let result;
    handlers.fetch({request:{method:'GET',mode:'navigate',url:origin+'/room/?host=1&roomHostId=visit'},respondWith(p){result=p;}});
    return (await result).text();
  };
  assert.equal(await load(),'new shell');
  assert.deepEqual(puts,[['./index.html','new shell']]);
  assert.deepEqual(matches,[]);
  online=false;
  assert.equal(await load(),'offline shell');
  assert.deepEqual(matches,['./index.html']);
});
