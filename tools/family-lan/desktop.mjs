import { spawn, fork } from 'node:child_process';
import { readFile, open } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { identify, stopGateway } from './control.mjs';
import { inventoryBackups } from './sealed-backup.mjs';
import { backupPreview } from './backup.mjs';

const root=dirname(fileURLToPath(import.meta.url));
const [configPath,command='start',flag]=process.argv.slice(2);

async function startComputer(config) {
  const entry=resolve(config.previewLauncher);
  const args=[entry,'--plan='+resolve(config.previewPlan)];
  // The existing preview starts only verified workers on their own ports.
  // Run it with the original plan and working directory, never a seeded database.
  await new Promise((ok,fail)=>{
    const child=spawn(process.execPath,args,{cwd:dirname(entry),windowsHide:true,stdio:'inherit'});
    child.once('error',fail);
    child.on('exit',code=>code===0 ? ok() : fail(Error('请先检查原电脑版启动器、数据库及端口。')));
  });
}

async function startMobile(config) {
  const log=await open(join(config.state,'launcher.log'),'a',0o600);
  try {
    const ready=await new Promise((ok,fail)=>{
      const child=fork(join(root,'start.mjs'),[resolve(configPath)],{
        cwd:root,detached:true,windowsHide:true,execArgv:[],stdio:['ignore',log.fd,log.fd,'ipc'],
      });
      const timer=setTimeout(()=>finish(Error('连接手机超时，请核对电脑的 Wi-Fi 和启动记录。')),45000);
      let finished=false;
      function finish(err,data) {
        if(finished)return;
        finished=true;
        clearTimeout(timer);
        child.unref();
        child.channel?.unref();
        if(err)fail(err); else ok(data);
      }
      child.once('error',finish);
      child.once('exit',()=>finish(Error('联调入口未启动。请确认连上家庭 Wi-Fi，端口 5943 和 5944 由本项目使用。')));
      child.once('message',data=>data?.ready&&finish(null,data));
    });
    const owner=await identify(config.ports.pair,await readFile(join(config.state,'pairing.key')));
    if(!owner || owner.ip!==ready.ip || owner.build!==config.signature || owner.gateway!==config.ports.gateway)
      throw Error('未能核实连接页身份，已停止自动打开。');
    console.log(ready.existing?'已复用原来的家庭连接。':'家庭连接已启动。');
    console.log('手机地址 https://'+owner.ip+':'+owner.gateway+'/');
  } finally { await log.close(); }
}

try {
  const config=JSON.parse(await readFile(resolve(configPath),'utf8'));
  if(command==='stop') {
    console.log(await stopGateway(config)?'手机连接已关闭。电脑版和原档案保留。':'家庭联调当前没有运行。');
  } else if(command==='backup') {
    await startComputer(config);
    const result=await backupPreview(config);
    console.log('已加密备份电脑端学习和小屋数据库，完整性校验通过。');
    console.log(result.dir);
    console.log('请将密钥文件另存到安全位置，切勿和备份一起转发。',result.keyFile);
    if(result.cleanup.preserved)console.log('部分旧备份无法安全清理，已保留。');
  } else if(command==='start') {
    const health=await inventoryBackups(config.state,Date.now(),false).catch(()=>null);
    if(!health || health.overdue)console.warn('没有近 30 天的有效备份清单，请及时备份并核验。');
    if(health && (health.older || health.uncertain))console.warn('备份清单检查 · 超龄',health.older,'其中保底',health.protectedOld,'待核对',health.uncertain,'请运行完整盘点。');
    await startComputer(config);
    await startMobile(config);
    const url='http://127.0.0.1:'+config.ports.pair+'/';
    console.log('电脑连接页 '+url);
    if (flag!=='--check' && process.platform==='win32') {
      const opener=spawn('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true,detached:true,stdio:'ignore'});
      opener.on('error',()=>console.log('请手动打开上面的电脑连接页。'));
      opener.unref();
    }
  } else throw Error('请使用桌面上的启动、停止或备份入口。');
} catch(error) {
  console.error('本次操作未完成。',/^[\u4e00-\u9fa5]/u.test(error.message)?error.message:
    '请检查本机配置、Node.js、网络和端口。原数据库没有被清空。');
  process.exitCode=1;
}
