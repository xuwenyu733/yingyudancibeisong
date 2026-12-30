// Use one real recording on every transport. No production ports or data stores.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../../',import.meta.url));
const dir=mkdtempSync(join(tmpdir(),'wq-native-check-'));
function run(command,...args){
  execFileSync(command,args,{cwd:root,stdio:'inherit',timeout:60000,windowsHide:true});
}
try{
  const source=resolve(root,'backend-English/src/pronunciation/media');
  const id='1d80dda188716e7628790c0d';
  const [file,segments]=Object.entries(JSON.parse(readFileSync(join(source,'index.json'),'utf8')))
    .find(([,rows])=>rows.some(row=>row[0]===id));
  const [,offset,length]=segments.find(row=>row[0]===id);
  const recording=readFileSync(join(source,file+'.mp3')).subarray(offset,offset+length);
  assert.equal(createHash('sha256').update(recording).digest('hex').slice(0,24),id);
  mkdirSync(join(dir,'api/pronunciation'),{recursive:true});
  mkdirSync(join(dir,'room'));
  for(const name of ['index.html','offline-study.js','room/index.html'])writeFileSync(join(dir,name),'fixture');
  const voice=join(dir,'api/pronunciation/example.mp3');
  writeFileSync(voice,recording);
  run('javac','--release','11','-encoding','UTF-8','-d',dir,
    'tools/device-trial/android/MediaRange.java','tools/device-trial/android/PageCycle.java',
    'tools/device-trial/android/ExportCopy.java','qa/native/ExportCopyTest.java',
    'qa/native/MediaRangeTest.java','qa/native/PageCycleTest.java');
  run('java','-cp',dir,'cn.wordquest.transfer.ExportCopyTest');
  run('java','-cp',dir,'cn.wordquest.trial.offline.MediaRangeTest',voice);
  run('java','-cp',dir,'cn.wordquest.trial.offline.PageCycleTest');
  if(process.platform!=='win32'){
    run('cc','-std=gnu17','-Wall','-Wextra','-Werror','-o',join(dir,'range-test'),'qa/native/asset-service.c');
    run(join(dir,'range-test'),dir);
  }else console.log('The POSIX responder is tested on macOS and Linux.');
}finally{rmSync(dir,{recursive:true,force:true})}
