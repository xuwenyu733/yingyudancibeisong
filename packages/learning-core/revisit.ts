import { computed, ref } from '@client/utils/reactivity';
import { playWordAudio } from '@client/utils/audio';
import type { PracticeRecap } from './practice-recap';
import { capturePracticeProfile, familyDeviceSession, practiceProfileIsCurrent, rememberWordSelection } from './practice-storage';
import { latestPractice } from './continuity';
import { validPracticeReceipt } from './practice-recap';

type Pronunciation={spelling:string; meaning:string; audioUrl?:string; wordId?:string; id?:string; unavailable?:boolean}
export function useReplyAudio(){
  const hint=ref(''),playing=ref('')
  let sequence=0,stop:(()=>void)|undefined
  function cancel(){
    ++sequence;stop?.();stop=undefined
    hint.value=playing.value=''
  }
  function pronounce(item:Pronunciation,slow=false){
    cancel()
    if(item.unavailable)return
    const profile=capturePracticeProfile(),run=sequence
    playing.value=item.wordId||item.id||item.spelling
    const report=(text:string)=>{if(run===sequence&&practiceProfileIsCurrent(profile))hint.value=text}
    if(!item.audioUrl){report('当前词没有配套录音，可先看拼写。');return}
    stop=playWordAudio({id:playing.value,meaning:item.meaning,spelling:item.spelling,audioUrl:item.audioUrl,example:'',phonetic:''},
      ()=>report('录音暂时播不了，请稍后重听。'),()=>report(''),slow?0.8:1,
      ()=>report('设备暂不支持慢放，正在以正常速度播放。'),()=>report('声音被打断了，点一下可以再听。'))
  }
  return {hint,playing,cancel,pronounce}
}

export function useRevisit(memo:()=>PracticeRecap|null,open:(id:string)=>void) {
  const selected=ref<string[]>([]),warning=ref(''),checking=ref(false)
  const playable=computed(()=>memo()?.wrongs.filter(row=>!row.unavailable)||[])
  const audio=useReplyAudio()
  function toggle(id:string){
    warning.value=''
    if(selected.value.includes(id))selected.value=selected.value.filter(key=>key!==id)
    else if(selected.value.length<20)selected.value=[...selected.value,id]
    else warning.value='一次可选 20 个词，请先练一组。'
  }
  function begin(){
    const ids=playable.value.filter(r=>selected.value.includes(r.wordId)).map(r=>r.wordId)
    if(capturePracticeProfile().childId!==memo()?.childId||!ids.length)return
    try{audio.cancel();open(rememberWordSelection(ids))}
    catch{warning.value='无法保存当前选择，请检查档案或存储空间。'}
  }
  async function retrieve(id:unknown,read:()=>void){
    if(checking.value||!validPracticeReceipt(id))return
    const profile=capturePracticeProfile()
    if(!profile.childId||!familyDeviceSession()){
      warning.value='这台设备没有本组明细。请用原设备查看，或先登录对应的家庭账号。';return
    }
    checking.value=true
    try{
      const state=await latestPractice(profile,id)
      if(!practiceProfileIsCurrent(profile))return
      read()
      warning.value=memo()?'':state==='offline'?'暂时没有连上学习服务，请联网后再试。':'未找到已结算明细，请核对孩子档案，或回原设备查看。'
    } finally {checking.value=false}
  }
  function reset(){
    selected.value=[];warning.value=''; audio.cancel()
  }
  return {selected,warning,checking,playable,toggle,begin,retrieve,reset,...audio}
}
