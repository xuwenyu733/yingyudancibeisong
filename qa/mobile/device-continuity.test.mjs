import {readFileSync, readdirSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import snapshotPlan from '../../tools/device-trial/mobile/snapshot-plan.cjs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {upgradeSnapshot, needsSnapshotUpgrade} from '../../tools/device-trial/mobile/upgrade.mjs';

const root=new URL('../../',import.meta.url);
const read=f=>readFileSync(new URL(f,root),'utf8');
test('trial fingerprints only its staged textbook, hints and examples without a previous backend dist',t=>{
  const tree=mkdtempSync(join(tmpdir(),'wq-isolated-plan-'));
  t.after(()=>rmSync(tree,{recursive:true,force:true}));
  const api=join(tree,'backend'),local=join(tree,'build','learning');
  const migration=join(api,'prisma','migrations','202612290001_fixture');
  mkdirSync(migration,{recursive:true});
  writeFileSync(join(migration,'migration.sql'),'CREATE TABLE "Fixture" (id TEXT);');
  const sources=['data/pep-catalog.js','data/pep-v1.json','data/seed.js','data/pep-phonetics.js','common/word.js',
    'data/pep-scenes-v1.json','data/pep-usage-v1.json','data/pep-example-forms-v1.json','data/lesson-speech-v1.json'];
  const populate=(dir,value)=>{
    for(const sub of ['data','common'])mkdirSync(join(dir,sub),{recursive:true});
    for(const file of sources)writeFileSync(join(dir,file),value);
  };
  populate(local,'fixture\n');
  const first=snapshotPlan(api,local);
  assert.match(first.catalog,/^[0-9a-f]{64}$/);
  assert.equal(first.migrations.length,1);
  populate(join(api,'dist'),'stale');
  populate(local,'fixture\r\n');
  assert.deepEqual(snapshotPlan(api,local),first);
  writeFileSync(join(local,'data/pep-usage-v1.json'),'changed');
  assert.notEqual(snapshotPlan(api,local).catalog,first.catalog);
  unlinkSync(join(local,'data/pep-v1.json'));
  assert.throws(()=>snapshotPlan(api,local),{code:'ENOENT'});
});
test('the Android trial filters avatar files before selection and validates the returning request',()=>{
  const entry=read('tools/device-trial/android/Entry.java');
  const picker=entry.slice(entry.indexOf('private boolean chooseAvatar'),entry.indexOf('public final class PhotoExport'));
  assert.match(entry,/AVATAR_TYPES=\{"image\/jpeg","image\/png","image\/webp"\}/);
  assert.match(picker,/Intent\.ACTION_OPEN_DOCUMENT/);
  assert.match(picker,/putExtra\(Intent\.EXTRA_MIME_TYPES,AVATAR_TYPES\)/);
  assert.doesNotMatch(picker,/ACTION_PICK_IMAGES/);
  assert.match(picker,/AVATAR_TYPES\)\.contains\(ExportCopy\.imageType\(getContentResolver\(\)\.getType\(selected\)\)\)/);
  assert.match(entry,/request==interruptedImport/);
  assert.match(entry,/avatarPicker!=null\?avatarRequest:interruptedImport/);
  assert.match(entry,/if\(request==avatarRequest\)receiveAvatar\(result,data\)/);
  assert.doesNotMatch(read('tools/device-trial/android/AndroidManifest.xml'),/READ_(EXTERNAL_STORAGE|MEDIA_IMAGES)/);
});
const sqlRoot='backend-English/prisma/migrations/';
const steps=readdirSync(new URL(sqlRoot,root)).filter(s=>/^\d{12}_/.test(s)).sort();
const plan={migrations:steps.filter(k=>k>='202612150001').map(version=>({version,statements:read(sqlRoot+version+'/migration.sql').replace(/^\s*--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean)})),catalog:'fixture-v1'};

function snapshot(last='2099'){
  const db=new DatabaseSync(':memory:');
  for(const name of steps.filter(id=>id<=last))db.exec(read(sqlRoot+name+'/migration.sql'));
  const request=sql=>{const st=db.prepare(sql);st.setReturnArrays(true);return st.all()};
  return {
    db, run:(s,params)=>params?db.prepare(s).run(...params):db.exec(s),
    exec:s=>[{values:request(s)}],
    prepare(s){const q=db.prepare(s);return {run:params=>q.run(...params),free(){}}},
    list:request,
  };
}
test('old device snapshot migrates once without losing settled records, changed words use fresh progress',()=>{
  const old=snapshot('202612270002_family_reminder_time'),fresh=snapshot();
  try{
    for(const s of [old,fresh])s.run("INSERT INTO Textbook VALUES ('book','课堂','演示',3,'上'); INSERT INTO Unit VALUES ('unit','book','第一课',1,1);");
    old.run("INSERT INTO Word(id,unitId,spelling,meaning,phonetic,example) VALUES ('term','unit','hello','你好','',''); INSERT INTO Parent(id,openid,nickname) VALUES('p','school','练习'); INSERT INTO Child(id,parentId,nickname,grade) VALUES('c','p','孩子',3); INSERT INTO StudyAttempt(id,childId,wordId,correct,day) VALUES ('a','c','term',1,'2026-12-25'); INSERT INTO Wallet(childId,balance,updatedAt) VALUES ('c',123,1)");
    fresh.run("INSERT INTO Word(id,unitId,spelling,meaning,phonetic,example) VALUES ('term','unit','window','窗户','','')");
    assert.equal(needsSnapshotUpgrade(old,plan),true);
    upgradeSnapshot(old,fresh,plan);
    assert.equal(needsSnapshotUpgrade(old,plan),false);
    assert.deepEqual(old.list("SELECT spelling,sortOrder FROM Word WHERE id='term'"),[['window',null]]);
    assert.deepEqual(old.list('SELECT a.freshContext,w.spelling,w.retired FROM StudyAttempt a JOIN Word w ON a.wordId=w.id'),[[0,'hello',1]]);
    assert.deepEqual(old.list('SELECT balance FROM Wallet'),[[123]]);
    assert.throws(()=>upgradeSnapshot(old,fresh,{catalog:'other',migrations:[{version:'9999',statements:['ALTER TABLE "Missing" ADD COLUMN "name" TEXT']}]}));
    assert.equal(needsSnapshotUpgrade(old,plan),false);
    assert.deepEqual(old.list('SELECT balance FROM Wallet'),[[123]]);
  }finally{fresh.db.close();old.db.close()}
});

test('a stalled browser install can be retried and old readiness messages cannot hide the new error',async()=>{
  const events={},timers=new Map(),label={style:{},replaceChildren(msg){this.text=msg;this.button=null},
    append(button){this.button=button},remove(){this.isConnected=false}};
  const document={createElement:tag=>tag==='div'?label:{},createTextNode:x=>x,body:{prepend(node){node.isConnected=true}}};
  const calls=[];
  const worker={postMessage:message=>calls.push(message)};
  const pending=Promise.withResolvers();
  let attempts=0;
  const serviceWorker={register:async()=>++attempts===1?pending.promise:{update:async()=>{}},
    ready:Promise.resolve(),controller:worker,addEventListener:(key,fn)=>events[key]=fn};
  new Function('navigator','document','location','setTimeout','clearTimeout',read('tools/device-trial/mobile/phone-install.js'))(
    {serviceWorker},document,{protocol:'https:'},(f,ms)=>{timers.set(f,ms);return f},f=>timers.delete(f));
  const tick=()=>{for(const f of [...timers.keys()]){timers.delete(f);f()}};
  tick();
  assert.equal(label.button?.textContent,'重新准备');
  await label.button.onclick();
  assert.deepEqual(calls,['trial-status']);
  events.message({source:worker,data:{kind:'trial-status',ready:true}});
  assert.match(label.text,/已备好/);
  pending.reject(new Error('old attempt'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(label.text,/已备好/);
  events.message({source:worker,data:{kind:'trial-status',ready:false}});
  events.message({source:{},data:{kind:'trial-status',ready:true}});
  tick();
  assert.equal(label.isConnected,true);
  assert.equal(label.button?.textContent,'重新准备');
});

test('trial still loads online pages and audio ranges when the browser cache is temporarily unavailable',async()=>{
  for(const mode of ['open','match','keys']){
    const events={},requests=[];
    const fail=async()=>{throw new Error('cache unavailable')};
    const caches={
      open:mode==='open'?fail:async()=>({match:mode==='match'?fail:async()=>undefined,put:fail}),
      keys:fail
    };
    const network=async (path,opts)=>{
      requests.push([path,opts.credentials]);
      return new Response('abcdef',{headers:{'Content-Type':path.endsWith('.mp3')?'audio/mpeg':'text/html'}});
    };
    new Function('self','location','caches','cacheName','essential','fetch',read('tools/device-trial/mobile/phone-worker.js'))(
      {addEventListener(k,v){events[k]=v}},{origin:'https://example.test'},caches,'wordquest-static-test',[],network);
    const get=(path,headers)=>{let answer;events.fetch({request:new Request('https://example.test'+path,{headers}),respondWith(r){answer=r}});return answer};
    assert.equal(await (await get('/room/?roomHostId=example')).text(),'abcdef');
    const clip=await get('/api/pronunciation/hello.mp3',{Range:'bytes=1-3'});
    assert.equal(clip.status,206);
    assert.equal(await clip.text(),'bcd');
    assert.deepEqual(requests,[['/room/index.html','omit'],['/api/pronunciation/hello.mp3','omit']]);
  }
});

test('device trial caches one room shell, both root paths and offline MP3 byte ranges',async()=>{
  const events={};
  const scope='https://web.example.test';
  const keys=[];
  const caches={open:async()=>({match:async k=>{keys.push(k);return new Response('abcdef',{headers:{'Content-Type':'audio/mpeg'}})}})};
  new Function('self','location','caches','cacheName','essential',read('tools/device-trial/mobile/phone-worker.js'))({addEventListener(k,v){events[k]=v}},{origin:scope},caches,'wordquest-static-test',[]);
  const get=(path,range,method='GET')=>{let p;events.fetch({request:new Request(scope+path,{method,headers:range?{Range:range}:{}}),respondWith(v){p=v}});return p};
  for(const request of ['/','/index.html','/room/index.html?roomHostId=one','/room/index.html?roomHostId=two'])await get(request);
  assert.deepEqual(keys,['/index.html','/index.html','/room/index.html','/room/index.html']);
  const addr='/api/pronunciation/fake.mp3';
  for(const [request,expected] of [['bytes=1-3','bcd'],['bytes=-2','ef'],['bytes=3-','def']]){
    const response=await get(addr,request);assert.equal(response.status,206);assert.equal(await response.text(),expected);
  }
  const head=await get(addr,'Bytes=-2','HEAD');
  assert.equal(head.status,206);
  assert.equal(head.headers.get('content-range'),'bytes 4-5/6');
  assert.equal(head.headers.get('content-length'),'2');
  assert.equal(await head.text(),'');
  for(const value of ['bytes=10-','bytes=-0','bytes=-','bytes=5-2','bytes=5','bytes=2-3,4-5','bytes=99999999999999999999999-']){
    const invalid=await get(addr,value);
    assert.equal(invalid.status,416);
    assert.equal(invalid.headers.get('content-range'),'bytes */6');
    assert.equal(await invalid.text(),'');
  }
});
test('native navigation failure can be retried without sending duplicate host commands',()=>{
  const txt=read('uniapp-English/scripts/bootstrap-app.template.js');
  const bind=new Function('window','document','notifyHost',txt.slice(txt.indexOf('let roomExitDispatched'),txt.indexOf('// Native webviews'))+'; return notifyAppHost');
  const callbacks=[],actions=[],pending=[],button={};
  const w={plus:{},setTimeout:fn=>pending.push(fn),uni:{navigateBack:options=>callbacks.push(options)}};
  const document={getElementById:id=>id==='wq-host-exit'?button:null,createElement:()=>({setAttribute(){}}),body:{appendChild(){}},addEventListener(){},removeEventListener(){}};
  const dispatch=bind(w,document,(name)=>actions.push(name));
  dispatch('room-access-exit');dispatch('room-access-exit');
  assert.equal(callbacks.length,1);
  callbacks[0].fail();
  assert.equal(button.disabled,false);
  dispatch('room-access-exit');
  assert.equal(callbacks.length,2);
  assert.equal(actions.length,0);
  const unavailable=bind({...w,uni:{}},document,()=>{});
  unavailable('room-access-exit');
  pending.at(-1)();
  assert.equal(button.disabled,false);
});

test('clearing one child removes only that child’s same-origin image and editor data',async()=>{
  const {stripTypeScriptTypes}=await import('node:module');
  const code=stripTypeScriptTypes(read('packages/learning-core/child-privacy.ts')).replace(/^import .*$/gm,'').replace(/^export /gm,'');
  const state=new Map()
  const api=new Function('capturePracticeProfile','keys','read','remove','write',code+'\nreturn {clearPrivateCopies,localWorkKinds}')(
    ()=>({account:'family-test',childId:'first'}),()=>[...state.keys()],k=>state.get(k),k=>state.delete(k),(k,v)=>state.set(k,v)
  )
  const prefix=id=>'wq-life-photo-draft-v1:'+encodeURIComponent(JSON.stringify(['room-'+id,id,'room-1']))
  const sample=id=>[prefix(id),prefix(id)+':'+'f'.repeat(32),prefix(id)+':'+'f'.repeat(32)+':image']
  const guard=[prefix('first')+':unsupported',prefix('first')+':'+'a'.repeat(32)+':test',...sample('other'),'unrelated']
  for(const k of [...sample('first'),...sample('second'),...guard])state.set(k,'synthetic')
  assert.deepEqual(api.localWorkKinds('first'),['小屋相片草稿'])
  api.clearPrivateCopies('family-test',['first','second'],'first')
  for(const k of sample('first'))assert.equal(state.has(k),false)
  for(const k of [...sample('second'),...guard])assert.equal(state.has(k),true)
  assert.deepEqual(api.localWorkKinds('first'),[])
  assert.deepEqual(api.localWorkKinds('second'),['小屋相片草稿'])
  api.clearPrivateCopies('family-test',['first','second'])
  assert.deepEqual([...state.keys()],guard)
})

test('a partial local cleanup reports a silent refusal, still cleans other records, and never touches a sibling with a matching suffix',async()=>{
  const {stripTypeScriptTypes}=await import('node:module');
  const code=stripTypeScriptTypes(read('packages/learning-core/child-privacy.ts')).replace(/^import .*$/gm,'').replace(/^export /gm,'');
  const key='wq-practice-v1:alpha:a:practice';
  const sibling='wq-practice-v1:alpha:b:review:a';
  const peer='wq-practice-v1:beta:a:practice';
  const queue='wq-context-outbox-v1:alpha';
  const state=new Map([
    [key,JSON.stringify({picked:'flower'})],
    ['wq-practice-recap-v1:alpha:a','personal recap'],
    [sibling,'sibling answer'],[peer,'other account'],[queue,JSON.stringify([{childId:'a'},{childId:'b'}])],
    ['wq_avatar_id:a','mint'],['wq_avatar_id:b','sky'],['wq_token','test-token'],
    ['wq-practice-v1:alpha:a:review','draft'],
  ]);
  let fail=true;
  const api=new Function('capturePracticeProfile','keys','read','remove','write',code+'\nreturn {clearPrivateCopies,localWorkKinds}')(
    ()=>({account:'alpha',childId:'a'}),()=>[...state.keys()],k=>state.get(k)??'',
    k=>{if(fail && k===key)return;state.delete(k)},(k,v)=>{if(!fail)state.set(k,v)}
  );
  assert.throws(()=>api.clearPrivateCopies('alpha',['a','b'],'a'),/清理/);
  for(const k of ['wq-practice-recap-v1:alpha:a','wq_avatar_id:a','wq-practice-v1:alpha:a:review'])assert(!state.has(k));
  assert(state.has(key));
  assert(api.localWorkKinds('a').includes('未完成或待同步的练习'));
  fail=false;
  api.clearPrivateCopies('alpha',['a','b'],'a');
  assert(!state.has(key));
  assert.deepEqual(JSON.parse(state.get(queue)),[{childId:'b'}]);
  assert.equal(state.get(sibling),'sibling answer');
  assert.equal(state.get(peer),'other account');
  assert.equal(state.get('wq_token'),'test-token');
  assert.equal(state.get('wq_avatar_id:b'),'sky');
  state.set(queue,JSON.stringify({unrecognized:true}));
  assert.throws(()=>api.clearPrivateCopies('alpha',['a','b'],'a'),/清理/);
  assert.equal(state.get(queue),JSON.stringify({unrecognized:true}));
  api.clearPrivateCopies('alpha',['a','b']);
  assert.deepEqual([...state.keys()].sort(),[peer,'wq_token'].sort());
})

async function loadTrial(file,args,expose){
  const {stripTypeScriptTypes}=await import('node:module')
  const code=stripTypeScriptTypes(read('tools/device-trial/mobile/'+file+'.ts')).replace(/^import .*$/gm,'').replace(/^export /gm,'')
  return new Function(...Object.keys(args),code+'\nreturn '+expose)(...Object.values(args))
}

test('trial worker creation and active timeout are recoverable without skipping queued requests',async()=>{
  const timers=[],seen=[],workers=[]
  let attempt=0
  class Worker{
    constructor(){if(!attempt++)throw Error('unavailable');workers.push(this)}
    postMessage(message){seen.push(message)}
    terminate(){this.closed=true}
  }
  const study=await loadTrial('phone-client',{location:new URL('https://example.test/'), Worker, window:{setTimeout:fn=>{timers.push(fn);return fn}},clearTimeout:()=>{}},'studyOnDevice')
  const run=url=>new Promise((success,fail)=>study({url:'https://example.test/api/'+url,success,fail}))
  assert.match((await run('first')).data.message,/未启动/)
  const active=run('current'),queued=run('next')
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(timers.length,1)
  assert.deepEqual(seen.map(m=>m.path),['/current'])
  timers.shift()()
  assert.match((await active).data.message,/保存确认/)
  assert.equal(workers[0].closed,true)
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(seen.map(m=>m.path),['/current','/next'])
  workers[1].onmessage({data:{id:seen[1].id,statusCode:200,data:'ok'}})
  assert.equal((await queued).data,'ok')
})

test('native study storage distinguishes a stale revision, corruption and the per-file limit without copying the current file for every write',async()=>{
  let current=3,reads=0,writes=0;
  const vault={
    revision:()=>current,
    read:()=>{reads++;return current===4?'!':'3\nold'},
    write:()=>{writes++;return current!==4}
  };
  const transfer=await loadTrial('phone-client',{location:new URL('https://appassets.androidplatform.net/'),window:{QuestVault:vault}},'nativeTransfer');
  assert.equal(transfer('write',2,'abc').conflict,true);
  assert.equal(transfer('write',3,'abc').nearLimit,false);
  assert.equal(transfer('write',3,'A'.repeat(21*1024*1024)).nearLimit,true);
  assert.match(transfer('write',3,'A'.repeat(24*1024*1024+1)).error,/单项/);
  assert.equal(reads,0);
  assert.equal(writes,2);
  current=4;
  assert.match(transfer('write',4,'abc').error,/校验/);
  assert.equal(reads,1);
});

test('trial verifies a native lost-write receipt by revision and exact bytes, never writes twice',async()=>{
  const src=read('tools/device-trial/mobile/work.js')
  for(const [stored,recovered] of [['3\nsnapshot',true],['4\nsnapshot',false],['3\ndifferent',false]]){
    const ops=[]
    const verify=new Function('native',src.slice(src.indexOf('async function verifiedWrite('),src.indexOf('async function commitSnapshot('))+'\nreturn verifiedWrite')(async op=>{
      ops.push(op);if(op==='write')throw Error('lost');return stored
    })
    if(recovered)await verify('snapshot',2)
    else await assert.rejects(verify('snapshot',2),/lost/)
    assert.deepEqual(ops,['write','read'])
  }
})

test('trial export shows the selected child, textbook and excluded work, then reuses sealed data after cancel only for this child',async()=>{
  let text='',reads=0,encryptions=0
  const native=[]
  const files=[],owner={childId:'student-111111'}
  const data={format:'wordquest.review.v1',textbookId:'test',nickname:'示例学生',grade:5,count:14}
  const api=await loadTrial('export-study',{
    uni:{showModal:options=>{text=options.content;options.success({confirm:true})}},
    request:async()=>{reads++;return data},
    sealArchive:async()=>{encryptions++;return {protected:'sealed'}},
    window:{DevicePhotos:{saveStudy:(value,name)=>{files.push([value,name]);return new Promise(resolve=>native.push(resolve))}}},
    onUnmounted:()=>{},ref:value=>({value}),
    localWorkKinds:()=>['未完成的练习'],localPracticeChoices:()=>[{fresh:false},{fresh:true},{fresh:true,waiting:true}]
  },'useTrialExport')
  let valid=true
  const adapter=api(()=>({start:()=>owner,current:p=>valid&&p===owner}),()=>'五年级下册')
  adapter.passcode.value=adapter.repeatPasscode.value='typed-before-hiding'
  assert.equal(adapter.sharingStudy(),false)
  assert.equal(adapter.passcode.value+adapter.repeatPasscode.value,'')
  adapter.passcode.value=adapter.repeatPasscode.value='test-password'
  await adapter.exportStudy()
  assert.match(text,/示例学生 · 5 年级 · 五年级下册 · 已学 14 词/)
  assert.match(text,/未完成或待提交 2 组/)
  assert.equal(adapter.passcode.value,'')
  assert.match(files[0][1],/^WordQuest-study-\d{14}\.json$/)
  adapter.saveAgain()
  assert.equal(files.length,1)
  assert.equal(adapter.sharingStudy(),true)
  native[0]('cancel')
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(adapter.sharingStudy(),false)
  assert.match(adapter.exportMessage.value,/已取消/)
  adapter.saveAgain()
  assert.equal(reads,1)
  assert.equal(adapter.sharingStudy(),true)
  assert.equal(encryptions,1)
  assert.deepEqual(files[0],files[1])
  valid=false
  native[1]('saved')
  await new Promise(resolve=>setImmediate(resolve))
  adapter.saveAgain()
  assert.equal(files.length,2)
  assert.equal(adapter.sharingStudy(),false)
  assert.equal(adapter.savedName.value,'')
  assert.equal(adapter.exportMessage.value,'')
  valid=true
  adapter.passcode.value=adapter.repeatPasscode.value='test-password'
  await adapter.exportStudy()
  native[2]('failed')
  await new Promise(resolve=>setImmediate(resolve))
  assert.match(adapter.exportMessage.value,/未完成/)
  adapter.saveAgain()
  native[3]('saved')
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(adapter.savedName.value,'')
  assert.match(adapter.exportMessage.value,/已完成/)
  assert.equal(encryptions,2)
  adapter.passcode.value=adapter.repeatPasscode.value='another-test-passphrase'
  await adapter.exportStudy()
  assert.equal(adapter.sharingStudy(),true)
  adapter.clearExport() // Real navigation or removal still cancels pending callbacks.
  native[4]('saved')
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(adapter.sharingStudy(),false)
  assert.equal(adapter.savedName.value+adapter.exportMessage.value,'')
})

test('trial album keeps the eight photos and bilingual metadata outside ordinary life writes',async()=>{
  const file=read('tools/device-trial/mobile/on-device.js')
  const {placedFurnitureKinds}=await import('../../pet-house/source-connected/economy.mjs')
  const slot=new Map(),writes=[]
  const vault={
    revision:name=>Number((slot.get(name)||'').split('\n')[0]),
    read:name=>slot.get(name)||'',
    write(name,version,value){
      const current=Number(this.read(name).split('\n')[0])
      if(current!==version)return false
      writes.push([name,value.length])
      slot.set(name,(version+1)+'\n'+value);return true
    }
  }
  const bind=()=>new Function('window','location','newLifeState','room','placedFurnitureKinds','validateLifeState','HOME_CHALLENGES','LIFE_CATALOG',
    "const childId='alpha',key='local-alpha';\n"+file.slice(file.indexOf('const storageId='),file.indexOf('async function start()'))+'\nreturn {album,service}')(
      {QuestVault:vault},{hostname:'appassets.androidplatform.net'},()=>({ticks:0}),
      {api:{getEstate:()=>({estate:{rooms:[{id:'room'}],activeRoomId:'room'}}),getShop:()=>({owned:['clover-planter','clover-planter--copy-2'],stored:['clover-planter']}),getCompanion:()=>({})}},
      placedFurnitureKinds,v=>v,[],{}
    )
  slot.set('album-alpha','1\n'+JSON.stringify({photos:[],state:{ticks:0},version:1}))
  const client=bind()
  for(let i=0;i<8;i++)await client.service.act({type:'photo-save',draftId:'pic'+i,title:'相册'+i,caption:'花园',phraseId:'garden',frame:'star',image:'data:image/jpeg;base64,'+'X'.repeat(5800)})
  await assert.rejects(client.service.act({type:'photo-save',draftId:'ninth'}),/8 张/)
  const again=bind(),page=await again.service.refresh()
  assert.equal(page.placedFurniture.filter(sku=>sku==='clover-planter').length,1)
  assert.equal(page.photos.length,8)
  assert.deepEqual(page.photos.map(photo=>photo.frame+':'+photo.phraseId+':'+photo.caption),Array(8).fill('star:garden:花园'))
  const original=vault.read('album-alpha')
  const state=await again.album.read()
  state.state.ticks++
  await again.album.write(state)
  assert.equal(writes.at(-1)[0],'life-alpha')
  assert.ok(writes.at(-1)[1]<100)
  assert.equal(vault.read('album-alpha'),original)
  // A page that has already read the album must not revive a removed photo.
  await client.service.act({type:'photo-delete',id:'pic4'})
  const afterDelete=await again.service.refresh()
  assert.equal(afterDelete.photos.length,7)
  assert.equal(afterDelete.photos.some(photo=>photo.id==='pic4'),false)
  assert.equal(afterDelete.state.ticks,1)
  await again.service.act({type:'photo-save',draftId:'replacement',title:'新作品',image:'data:image/jpeg;base64,QQ=='})
  assert.equal((await client.service.refresh()).photos[0].title,'新作品')
})

test('trial room nickname stays in the matching current profile and frame',async()=>{
  const owner={childId:'alpha',session:{token:'synthetic'}}
  let current=true,leave
  const host={}
  const open=await loadTrial('phone-room',{
    capturePracticeProfile:()=>owner,request:async()=>({child:{id:'alpha',nickname:'示例昵称',grade:3}}),
    requirePracticeProfile:()=>{},roomHostSequence:0,location:{href:'https://test.invalid/'},
    buildRoomUrl:()=>({url:'/room/index.html',pendingIds:['item'],pendingPayload:'[{"eventId":"item"}]'}),practiceProfileIsCurrent:()=>current,
    window:Object.assign(host,{addEventListener:(_,method)=>{leave=method}})
  },'buildAuthenticatedRoomUrl')
  const result=await open()
  assert.ok(!decodeURIComponent(result.url).includes('示例昵称'))
  const url=new URL(result.url),hidden=new URLSearchParams(url.hash.slice(1))
  for(const key of ['childId','grade','pending'])assert.equal(url.searchParams.has(key),false)
  assert.equal(hidden.get('childId'),'alpha')
  assert.equal(hidden.get('grade'),'3')
  assert.deepEqual(JSON.parse(hidden.get('pending')),[{eventId:'item'}])
  assert.equal(host.questTrialDisplay(result.hostId),'示例昵称')
  assert.equal(host.questTrialDisplay('other'),'')
  current=false
  assert.equal(host.questTrialDisplay(result.hostId),'')
  leave()
  assert.equal(host.questTrialDisplay,undefined)
})
