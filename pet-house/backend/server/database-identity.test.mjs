import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { connectionOptions, loadConfig } from './config.mjs';

test('a local public key is passed to the pool and migrations, and a missing or invalid file fails closed',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'wq-db-identity-'));
  const config=join(folder,'app.json'),file=join(folder,'server.pem');
  const values={host:'127.0.0.1',database:'pet_room',user:'fixture',password:'unconnected',serverPublicKeyFile:'server.pem'};
  try{
    await writeFile(config,JSON.stringify(values),{flag:'wx'});
    const env={PET_ROOM_MYSQL_CONFIG:config,PET_ROOM_MYSQL_ADMIN_CONFIG:config};
    await assert.rejects(loadConfig({env}),/公钥/);
    await writeFile(file,'invalid public key',{flag:'wx'});
    await assert.rejects(loadConfig({env}),/公钥/);
    const {publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
    const pem=publicKey.export({type:'spki',format:'pem'}).toString().trim();
    await writeFile(file,pem);
    assert.equal((await loadConfig({env})).serverPublicKey,pem);
    await writeFile(file,pem+'\n\0');
    for(const admin of [false,true]){
      const options=connectionOptions(await loadConfig({env,admin}));
      assert.equal(options.serverPublicKey,pem);
      assert.notEqual(options.allowPublicKeyRetrieval,true);
    }
    await assert.rejects(loadConfig({env:{...env,PET_ROOM_MYSQL_PUBLIC_KEY_FILE:'absent.pem'}}),/公钥/);
  }finally{
    await unlink(config).catch(()=>{});
    await unlink(file).catch(()=>{});
    await rmdir(folder);
  }
});
