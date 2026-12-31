import { sealArchive } from './protected-archive';
import { ref, onUnmounted } from 'vue';
import { localWorkKinds } from './child-privacy';
import { localPracticeChoices } from './practice-storage';
import { request } from '../api/http';
import type { useGuardianPage } from '../utils/use-guardian-page';

type Archive = { reviewLimitPerDay?:number; newWordsPerDay?:number; format: 'wordquest.review.v1'|'wordquest.review.v2'; count: number; nickname: string };

// Pass the snapshot only to an explicit OS file-creation dialog or the
// browser download action. Never send it to a remote service from this build.
function saveFile(archive: Awaited<ReturnType<typeof sealArchive>>,name:string) {
  const json = JSON.stringify(archive);
  const native = (window as Window & { DevicePhotos?: { saveStudy?: (s: string,name:string) => boolean | Promise<string> } }).DevicePhotos;
  if (native?.saveStudy) {
    const response=native.saveStudy(json,name);
    if (!response) throw Error();
    if (typeof response!=='boolean')return response;
    return '请在系统窗口中选择保存位置。取消后可重新导出。';
  }
  const link = document.createElement('a');
  link.download = name;
  link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  document.body.appendChild(link);
  try { link.click(); }
  finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }
  return '请在下载或“文件”中查找 '+name+'。若未下载，可在此重试。';
}

export function useTrialExport(guardian: () => ReturnType<typeof useGuardianPage>, bookName:(id:string)=>string) {
  const passcode=ref(''),repeatPasscode=ref('');
  const exporting = ref(false);
  const exportMessage = ref('');
  const savedName=ref(''),unfinished=ref(0)
  let retry:(()=>void)|undefined
  let nativeJob=0,waiting=false;
  // Only the reply-based native sheet may resume the same visible parent page.
  // Never keep a typed migration passphrase across a visibility change.
  function sharingStudy() {
    passcode.value=repeatPasscode.value='';
    return waiting;
  }
  const clearSaved=()=>{nativeJob++;waiting=false;retry=undefined;savedName.value=''}
  const clearExport = () => { clearSaved();unfinished.value=0; passcode.value=repeatPasscode.value=''; exportMessage.value = ''; exporting.value = false; };
  function saveAgain(){if(!exporting.value && !waiting)retry?.()}
  onUnmounted(clearExport);
  async function exportStudy(){
    const page=guardian(),profile=page.start();
    if(!profile?.childId||exporting.value||waiting)return;
    if(Array.from(passcode.value.trim()).length<10||passcode.value!==repeatPasscode.value){
      exportMessage.value='请设置至少 10 位独立迁移口令，并核对两次输入。';return;
    }
    clearSaved();exportMessage.value='';exporting.value=true;
    const secret=passcode.value;
    let error='未读到学习记录，请核对当前孩子并重试。';
    try{
      const data=await request<Archive & {grade:number;textbookId:string}>('/children/offline-export',{learningChildId:profile.childId});
      if(!page.current(profile)||!data||!['wordquest.review.v1','wordquest.review.v2'].includes(data.format))throw Error();
      const pending=localWorkKinds(profile.childId);
      unfinished.value=localPracticeChoices().filter(p=>!p.fresh||p.waiting).length;
      if(unfinished.value)exportMessage.value='有 '+unfinished.value+' 组练习未完成或待提交。可先回首页继续。'
      const approved=await new Promise<boolean>(done=>uni.showModal({
        title:'导出已结算的学习记录？',
        content:data.nickname+' · '+data.grade+' 年级 · '+bookName(data.textbookId)+' · 已学 '+data.count+' 词。'+
          (unfinished.value?'未完成或待提交 '+unfinished.value+' 组。':'')+(pending.length?'当前还有'+pending.join('、')+'，不会随文件迁移。可先取消，完成或保存手头练习后再导出。':'')+
          (data.newWordsPerDay?'每天 '+data.newWordsPerDay+' 个新词，复习上限 '+(data.reviewLimitPerDay??40)+' 题。':'')+
          '请把迁移文件与口令分开保管。遗忘口令需回到本机重新导出。',
        confirmText:'确认导出',cancelText:'取消',fail:()=>done(false),success:r=>done(r.confirm)
      }));
      if(!page.current(profile)||!approved)return;
      passcode.value=repeatPasscode.value='';
      error='本机加密失败，请确认正在使用安全网页或新版应用，原件未变。';
      const sealed=await sealArchive(data,secret);
      if(!page.current(profile))return;
      error='系统没有打开保存位置，请检查手机存储后重试。';
      const stamp=new Date().toISOString().replace(/\D/g,'').slice(0,14);
      const name='WordQuest-study-'+stamp+'.json';
      const nickname=data.nickname;
      savedName.value=name
      retry=()=>{
        if(!page.current(profile)){clearExport();return}
        try{
          const message=saveFile(sealed,name);
          if(typeof message==='string') {
            exportMessage.value=nickname+' · '+name+'。'+message;
            return;
          }
          const job=++nativeJob;
          exporting.value=waiting=true;
          exportMessage.value='请在系统窗口选择保存位置或分享方式。';
          void message.catch(()=>'failed').then(status=>{
            if(job!==nativeJob)return;
            if(!page.current(profile)){clearExport();return}
            exporting.value=waiting=false;
            if(status==='saved')clearSaved();
            exportMessage.value=status==='saved'?'系统已完成本次导出。':status==='cancel'?
              '已取消，原档案仍保留。':'导出未完成，请核对保存位置后重试。';
          });
        }
        catch{exportMessage.value=error}
      }
      retry()
    }catch{if(page.current(profile))exportMessage.value=error}
    finally{if(page.current(profile)&&!waiting)exporting.value=false}
  }
  return { passcode, repeatPasscode, exporting, exportMessage, exportStudy, clearExport, sharingStudy, saveAgain, savedName, unfinished };
}
