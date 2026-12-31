import { test } from 'node:test';
import assert from 'node:assert/strict';
test('browser export never includes a private caption in the filename and always releases the anchor',async()=>{
  let target,removed=0,deny=false;
  const doc={defaultView:{},createElement:()=>({
    click(){target=this.download;if(deny)throw Error('dismissed')},
    remove(){removed++},
  }),body:{append(){}}};
  const options={doc,title:'不可带出名称',image:'data:image/jpeg;base64,AA=='};
  assert((await exportLifePhoto(options)).ok);
  assert.match(target,/^WordQuest-postcard-\d{17}\.jpg$/);
  deny=true;
  await assert.rejects(exportLifePhoto(options),/dismissed/);
  assert.equal(removed,2);
});

import {exportLifePhoto,recoverPhotoTransfers} from '../life-photo.mjs';

function fixture(reason='',clean=true){
  const deleted=[],keys=new Map(),calls=[];
  let path;
  const window={
    crypto:globalThis.crypto,
    localStorage:{
      get length(){return keys.size},
      getItem(k){return keys.get(k)},setItem(k,v){keys.set(k,v)},removeItem(k){keys.delete(k)},key(i){return [...keys.keys()][i]},
    },
    plus:{
      nativeObj:{Bitmap:class {
        loadBase64Data(_,done){done()}
        save(target,_opt,done){path=target;done({target:'/internal/'+target})}
        clear(){calls.push('cleared')}
      }},
      gallery:{save(_,yes,no){calls.push('gallery');reason?no({message:reason}):yes({target:'/Pictures/final.jpg'})}},
      io:{resolveLocalFileSystemURL(name,success){success({name:name.split('/').pop(),remove(ok,no){
        if(!clean)return no({message:'busy'});
        deleted.push(name);ok();
      }})}}
    }
  };
  return {doc:{defaultView:window},keys,deleted,calls,get path(){return path},unlock(){clean=true}};
}
test('native transfer cleans only its own private JPEG, including cancellation and denied gallery access',async()=>{
  for(const reason of ['','cancel','permission denied','device full','unknown']){
    const f=fixture(reason);
    const p=exportLifePhoto({image:'fixture',doc:f.doc,draft:true});
    if(!reason)assert.match((await p).message,/已保存/);
    else if(reason==='cancel')assert.equal((await p).cancelled,true);
    else await assert.rejects(p,reason.startsWith('permission')?/权限.*草稿/:reason.includes('full')?/空间.*草稿/:/稍后重试.*草稿/);
    assert.deepEqual(f.deleted,[f.path]);
    assert.equal(f.keys.size,0);
    assert.deepEqual(f.calls,['gallery','cleared']);
  }
});
test('interrupted cleanup retries only an expired marker and never the album, draft or active export',async()=>{
  const f=fixture('',false);
  await exportLifePhoto({image:'test',doc:f.doc});
  assert.equal(f.keys.size,1);
  f.keys.set('wq-gallery-transfer:different-file','1');
  f.keys.set('wq-life-photo-draft-v1:sample','1');
  f.unlock();
  assert.equal(await recoverPhotoTransfers(f.doc.defaultView),0);
  assert.equal(await recoverPhotoTransfers(f.doc.defaultView,Date.now()+100000),1);
  assert.deepEqual(f.deleted,[f.path]);
  assert.equal(f.keys.size,2);
});
test('the Apple room waits for this system share receipt and retains the draft on failure',async()=>{
  const doc={defaultView:{location:{origin:'http://127.0.0.1:39862'},DevicePhotos:{}}};
  for(const result of ['cancel','saved','failed']){
    const gate=Promise.withResolvers();
    doc.defaultView.DevicePhotos.save=()=>gate.promise;
    const p=exportLifePhoto({doc,image:'fixture',draft:true});
    gate.resolve(result);
    if(result==='failed')await assert.rejects(p,/草稿仍在本页/);
    else assert.equal((await p).ok,result==='saved');
  }
});
