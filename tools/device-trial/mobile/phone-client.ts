interface PhoneOptions {
  url:string; method?:string; data?:Record<string,unknown>; header?:Record<string,string>;
  success:(value:{statusCode:number;data:unknown})=>void; fail:(reason:{errMsg:string})=>void;
}
type Receipt={statusCode:number;data:unknown}
const unavailable=(message:string):Receipt=>({statusCode:503,data:{message}});
let worker:Worker|undefined;
let sequence=0;
let queued=Promise.resolve();
let recovering=false;
let warnedLargeFile=false;
const nativeHost=()=>location.hostname==='appassets.androidplatform.net';
const prefix='另一页已有更新，请先核对最新档案。';
function nativeTransfer(storage:string,revision:number,payload:string) {
  const vault=(window as any).QuestVault;
  if(!vault || !nativeHost())return {error:'请从本机试用版重新进入。'};
  const key=storage==='backup'||storage==='readBackup'?'study-backup':'study';
  if(storage==='read'||storage==='readBackup'){
    const current=vault.read(key);
    return {value:current,nearLimit:current.length>20*1024*1024};
  }
  if(storage!=='write'&&storage!=='backup')return {error:'不支持的设备操作'};
  const current=typeof vault.revision==='function'?null:vault.read(key);
  const version=current===null?Number(vault.revision(key)):current?Number(current.split('\n',1)[0]):0;
  if(!Number.isSafeInteger(version)||version<0)return {error:'档案未能核对，保留原文件。请勿卸载应用。'};
  if(key==='study'&&version!==revision)return {error:prefix,conflict:true};
  if(payload.length>24*1024*1024)return {error:'学习档案已达到本机单项 24 MiB 上限。请到家长中心导出学习记录，并保留原应用。'};
  if(!vault.write(key,version,payload)){
    if(vault.read(key)==='!')return {error:'档案校验未通过，原件已保留。请重新打开并检查备份。'};
    return {error:'写入失败，请核对当前档案和手机空间。'};
  }
  if(key==='study-backup' && vault.read(key)!==(version+1)+'\n'+payload)
    return {error:'升级前备份未核对成功。原档案未替换。'};
  return {value:true,nearLimit:payload.length>20*1024*1024};
}
function send(options:PhoneOptions):Promise<Receipt> {
  return new Promise(resolve=>{
    let target:Worker;
    try {
      if(!worker){
        worker=new Worker('/offline-study.js');
        if(nativeHost())worker.postMessage({storage:'native'});
        if(recovering)worker.postMessage({storage:'recover'});
      }
      target=worker;
    } catch{
      worker?.terminate();worker=undefined;
      resolve(unavailable('本机学习引擎未启动，请确认试用资源完整，或更新系统浏览器后重试。'));return;
    }
    const id=++sequence;
    // The worker runs SQLite serially. Only the active job can time out.
    const timer=window.setTimeout(()=>abort('没有收到本机保存确认。请刷新核对进度，暂勿重复提交。'),45000);
    function finish(result:Receipt) {
      clearTimeout(timer);
      target.onerror=target.onmessageerror=target.onmessage=null;
      resolve(result);
    }
    function abort(message:string) {
      target.terminate();
      if(worker===target)worker=undefined;
      finish(unavailable(message));
    }
    target.onmessage=event=>{
      if(worker!==target)return;
      if(event.data?.storage){
        const {storage,revision,payload,rid}=event.data;
        let result:ReturnType<typeof nativeTransfer>;
        try { result=nativeTransfer(storage,revision,payload); }
        catch { result={error:'未能读取本机存储，请保持原应用并重试。'}; }
        try{target.postMessage({storage:'reply',rid,result})}catch{abort('存储确认暂时未送达，请刷新核对进度。');return}
        if(result.nearLimit&&!warnedLargeFile){
          warnedLargeFile=true;
          uni.showToast({title:'档案接近本机上限，请到家长中心导出。',icon:'none',duration:4000});
        }
        return;
      }
      const reply=event.data;
      if(!reply||reply.id!==id)return;
      if(reply.backupAvailable && !recovering){
        uni.showModal({
          title:'原档案暂时无法打开',
          content:'可以只读查看升级前的本机备份。不会覆盖原档案，进入后请先到家长中心导出进度。',
          confirmText:'查看备份',cancelText:'保留原件',
          success:answer=>{
            if(!answer.confirm)return;
            recovering=true;worker?.terminate();worker=undefined;
            const banner=document.createElement('div');banner.setAttribute('role','alert');banner.textContent='升级前备份 · 只读，请先在家长中心导出，重启退出。';banner.style.cssText='position:sticky;top:0;z-index:2000;background:#fff0cd;color:#5a3317;padding:6px;text-align:center';document.body.prepend(banner);
            uni.reLaunch({url:'/pages/auth/login'});
          }
        });
      }
      finish(reply);
    };
    target.onerror=target.onmessageerror=()=>abort('本机学习服务中断，原档案仍保留。请重新打开。');
    try{
      const path=options.url.slice((location.origin+'/api').length);
      target.postMessage({path,id,method:options.method||'GET',header:options.header,data:options.data?JSON.parse(JSON.stringify(options.data)):{}});
    }catch{abort('无法读取本机资料，请重试。')}
  });
}
export function studyOnDevice(options:PhoneOptions) {
  queued=queued.then(()=>send(options)).then(reply=>options.success(reply)).catch(()=>{options.fail({errMsg:'本机学习服务暂不可用'});});
}
