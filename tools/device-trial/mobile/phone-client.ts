interface PhoneOptions {
  url:string; method?:string; data?:Record<string,unknown>; header?:Record<string,string>;
  success:(value:{statusCode:number;data:unknown})=>void; fail:(reason:{errMsg:string})=>void;
}
let worker:Worker|undefined;
let sequence=0;
const jobs=new Map<number,{done:PhoneOptions;timeout:number}>();
function reset(target:Worker) {
  if(worker!==target)return;
  worker.terminate();worker=undefined;
  for(const {done,timeout} of jobs.values()){
    clearTimeout(timeout);
    done.success({statusCode:503,data:{message:'学习资料还没准备好，请重试。'}});
  }
  jobs.clear();
}
export function studyOnDevice(options:PhoneOptions) {
  if(!worker){
    const target=new Worker('/offline-study.js');
    worker=target;
    const vault=(window as any).QuestVault;
    const localVault=location.hostname==='appassets.androidplatform.net';
    if(localVault)target.postMessage({storage:'native'});
    target.onmessage=event=>{
      if(event.data?.storage){
        const {storage,revision,payload,rid}=event.data;
        let result:string|boolean=false;
        try {
          if(localVault&&target===worker&&storage==='read')result=vault.read('study');
          if(localVault&&target===worker&&storage==='write')result=vault.write('study',revision,payload);
        } catch {}
        target.postMessage({storage:'reply',rid,result});
        return;
      }
      const {id,statusCode,data}=event.data;
      const job=jobs.get(id);if(!job)return;
      jobs.delete(id);clearTimeout(job.timeout);
      job.done.success({statusCode,data});
    };
    target.onerror=()=>reset(target);
    target.onmessageerror=()=>reset(target);
  }
  const id=++sequence;
  const target=worker;
  const timeout=window.setTimeout(()=>reset(target),45000);
  jobs.set(id,{done:options,timeout});
  try {
    const path=options.url.slice((location.origin+'/api').length);
    worker.postMessage({path,id,method:options.method||'GET',header:options.header,data:options.data?JSON.parse(JSON.stringify(options.data)):{}});
  } catch {
    jobs.delete(id);clearTimeout(timeout);options.success({statusCode:500,data:{message:'无法保存本机资料，请重试。'}});
  }
}