import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,readFile,readdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {tmpdir} from 'node:os';
const root=fileURLToPath(new URL('../../',import.meta.url)),launcher=path.join(root,'启动小屋.ps1'),workspace=path.join(tmpdir(),'pet-room-launcher-qa');
const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
async function fixture(t){await mkdir(workspace,{recursive:true});const dir=await mkdtemp(path.join(workspace,'case-'));t.after(async()=>{assert(path.resolve(dir).startsWith(workspace+path.sep));await rm(dir,{recursive:true,force:true});});await mkdir(path.join(dir,'bin'));await mkdir(path.join(dir,'relative'));const file=path.join(dir,'relative','test.json');await writeFile(file,JSON.stringify({host:'127.0.0.1',user:'test-only',password:'',database:'pet_room',httpPort:9911}));await writeFile(path.join(dir,'bin','node.cmd'),'@echo off\r\necho NODE_CONFIG=%PET_ROOM_MYSQL_CONFIG%\r\necho NODE_SCRIPT=%1\r\nexit /b 0\r\n');const env={...process.env};const savedPath=env.Path||env.PATH;delete env.Path;delete env.PATH;env.Path=path.join(dir,'bin')+';'+savedPath;env.PET_ROOM_MYSQL_CONFIG='relative/test.json';env.PET_ROOM_MYSQL_PASSWORD='test-only-password';delete env.PET_ROOM_MYSQL_PASSWORD_FILE;delete env.PORT;return {dir,file,env};}
function run(command,{dir,env}){return spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(command,'utf16le').toString('base64')],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:15000});}
test('launcher resolves a relative config before changing directory and restores its environment', {skip:process.platform!=='win32'},async t=>{const f=await fixture(t),result=run('& '+quote(launcher)+" -CheckOnly -NonInteractive; Write-Output ('RESTORED_CONFIG=' + $env:PET_ROOM_MYSQL_CONFIG)",f);assert.equal(result.status,0,result.stderr);assert(result.stdout.includes('NODE_CONFIG='+f.file));assert(result.stdout.includes('NODE_SCRIPT=server/check-connection.mjs'));assert(result.stdout.includes('RESTORED_CONFIG=relative/test.json'));});
test('launcher links follow configured ports and PORT overrides', {skip:process.platform!=='win32'},async t=>{const f=await fixture(t);for(const port of [null,'9922']){if(port)f.env.PORT=port;const result=run('& '+quote(launcher)+' -NonInteractive',f);assert.equal(result.status,0,result.stderr);assert(result.stdout.includes('http://127.0.0.1:'+(port||'9911')+'/?storage=mysql'));}});
test('missing background credentials fail without waiting on an invisible prompt', {skip:process.platform!=='win32'},async t=>{const f=await fixture(t);delete f.env.PET_ROOM_MYSQL_PASSWORD;const started=Date.now(),result=run('& '+quote(launcher)+' -NonInteractive',f);assert.notEqual(result.status,0);assert.equal(result.error,undefined);assert(Date.now()-started<10000);assert.match(result.stderr,/非交互启动没有可用的数据库口令/);assert(!result.stdout.includes('NODE_SCRIPT='));});

test('Windows launchers use a language-neutral filename and Windows PowerShell can read Chinese source',async()=>{
  const files=(await readdir(root)).filter(file=>file.endsWith('.ps1'));
  assert.ok(files.includes('启动小屋.ps1'));
  for (const file of files) {
    const bytes=await readFile(path.join(root,file));
    assert.equal(bytes.subarray(0,3).toString('hex'),'efbbbf',file);
    const command=await readFile(path.join(root,file.replace(/\.ps1$/,'.cmd')),'utf8');
    assert.match(command,/"%~dpn0\.ps1"/,file);
  }
});
