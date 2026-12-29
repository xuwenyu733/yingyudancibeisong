<script setup lang="ts">
import { nextTick, ref, watch, onUnmounted, computed } from 'vue'
import { request } from '../api/http'
import { errorMessage } from '../utils/format'
import { guardianAction, guardianOpen, guardianApproved, guardianApprovalCurrent, lockGuardian, acceptGuardian, pendingGuardian } from '../utils/guardian-access'
import { capturePracticeProfile, practiceProfileIsCurrent } from '../utils/practice-storage'
import { learningSessionIsCurrent } from '../utils/learning-session'
import { clearPrivateCopies, privacyNotice, localWorkKinds, listLocalCopies, removeLocalCopy, type LocalCopy } from '../utils/child-privacy'
import { read, remove, write } from '../utils/platform-storage'

const props=defineProps<{ connected: boolean; childId?: string|null; nickname?:string; ids: string[]; localOnly?:boolean }>()
const emit=defineEmits<{(e:'end'):void}>()
const dialog=ref<'none'|'record'|'child'|'family'|'leave'|'clearChat'>('none')
const busy=ref(false), error=ref(''), account=ref(''), password=ref(''), confirmText=ref('')
const erasePhrase=computed(()=>dialog.value==='family'?'注销家庭账号':'删除孩子档案')
const showing=computed(()=>guardianOpen.value || dialog.value!=='none')
const pending=ref(''), accepted=ref(''), dirty=ref(false)
const affected=ref('')
const copies=ref<LocalCopy[]>([])
const viewing=ref<LocalCopy>()
function reviewDate(stamp:string){const ms=Date.parse(stamp);return Number.isFinite(ms)?new Date(ms+28800000).toISOString().slice(0,10)+'（北京时间）':'核对当天'}
type PrivacyStatus={acceptedAt?:string;pending?:string;version?:string;hasOrders?:boolean;ticket?:string;seen?:boolean;subject?:{nickname:string;grade:number};roomsDone?:number;roomsTotal?:number;needsReview?:boolean;reviewOutcome?:string;reviewClosedAt?:string}
const privacy=ref<PrivacyStatus>({})
const known=ref(false), confirmRemove=ref(false)
const subjectMismatch=computed(()=>pending.value.startsWith('child:') && pending.value!=='child:'+props.childId)
function inspectWork(only?:string) {
  const kinds=localWorkKinds(only,props.ids)
  dirty.value=kinds.length>0
  affected.value=kinds.join('、')
}
let confirmedIds:string[]=[]
function prepareErase(scope:'family'|'child') {
  confirmedIds=props.ids.slice()
  if(!known.value || busy.value)return
  inspectWork(scope==='child'?props.childId||undefined:undefined)
  dialog.value=scope
}
function forgetCopy() {
  if (!viewing.value) return
  if(!confirmRemove.value){confirmRemove.value=true;return}
  confirmRemove.value=false
  try {removeLocalCopy(viewing.value);viewing.value=undefined;copies.value=listLocalCopies()}
  catch (e){error.value=errorMessage(e)}
}
async function submitReview() {
  if(busy.value || !privacy.value.hasOrders || privacy.value.ticket)return
  const profile=capturePracticeProfile()
  const seq=turn
  busy.value=true
  try {
    const status=await request<PrivacyStatus>('/auth/guardian/review',{method:'POST'})
    if(seq!==turn || !practiceProfileIsCurrent(profile))return
    privacy.value=status
    pending.value=status.pending||''
    dialog.value='record'
  } catch(e){if(seq===turn && practiceProfileIsCurrent(profile)&&dialog.value==='record')error.value=errorMessage(e)}
  finally{if(seq===turn)busy.value=false}
}
const title=computed(()=>guardianOpen.value?'请家长确认':dialog.value==='record'?'家庭隐私与数据管理':dialog.value==='leave'?'退出前核对资料':erasePhrase.value)
const wipe=()=>{password.value=account.value=confirmText.value=error.value=''}
let turn=0
function close() {
  turn++
  wipe()
  copies.value=[]
  viewing.value=undefined
  privacy.value={}
  known.value=confirmRemove.value=dirty.value=false
  confirmedIds=[]
  pending.value=accepted.value=affected.value=''
  dialog.value='none'
  busy.value=false
  if(guardianOpen.value) lockGuardian()
}
// The panel stays mounted while its parent reloads. Drop the previous
// profile's private data even when an older request is still running.
function resetProfile() {
  close()
  if(guardianApproved.value && !guardianApprovalCurrent())lockGuardian()
}
function finishApproval() {
  if(guardianApprovalCurrent()) void request('/auth/guardian/lock',{method:'POST'}).catch(()=>undefined)
  lockGuardian()
}
function conceal() {
  // Keep a pending deletion or logout receipt alive, but never leave a
  // completed confirmation form ready to submit on a shared computer.
  const retype=!busy.value && !!(password.value || confirmText.value || account.value)
  wipe()
  viewing.value=undefined
  confirmRemove.value=false
  if(retype && !guardianOpen.value)error.value='离开页面后已清空验证信息，请重新填写。'
  finishApproval()
}
function leave() {
  close()
  finishApproval()
}
function logout() {
  if (props.localOnly) { emit('end'); return }
  close()
  inspectWork()
  dialog.value='leave'
}
function clearSessionNotice(text:string){
  try { write('wq_exit_message',text) } catch { /* Storage may be disabled. */ }
}
async function exit(forget:boolean) {
  if(busy.value) return
  const seq=turn
  busy.value=true
  const profile=capturePracticeProfile()
  try {
    if(forget) {
      if (!props.connected) {remove('wq_browser_device_key');if (read('wq_browser_device_key')) throw new Error('体验身份未清除。请先关闭其他窗口，再试一次。')}
      clearPrivateCopies(profile.account,props.ids)
    }
    if (props.connected) {
      try { await request('/auth/logout',{method:'POST',learningChildId:''}) }
      catch {
        if(!learningSessionIsCurrent(profile.session))return
        clearSessionNotice('本机已退出，暂未收到服务器确认。可用其他设备在家长中心撤销此登录。')
      }
    }
    if(learningSessionIsCurrent(profile.session))emit('end')
  } catch(e){if(seq===turn)error.value=errorMessage(e)}
  finally {if(seq===turn)busy.value=false}
}
async function authorize() {
  const challenge=pendingGuardian()
  if (!challenge || busy.value) return
  const generation=turn
  busy.value=true
  error.value=''
  const data={username:account.value.trim(),password:password.value}
  password.value=''
  try {
    const startedAt=Date.now()
    const proof=await request<{grant:string;expiresIn:number}>('/auth/guardian/unlock',{method:'POST',data})
    if (generation === turn) acceptGuardian(Object.assign(proof,{elapsedMs:Math.max(0,Date.now()-startedAt)}),challenge)
  } catch(e){if(generation===turn)error.value=errorMessage(e)}
  finally{if(generation===turn)busy.value=false}
}
async function manage() {
  close()
  dialog.value='record'
  const seq=turn
  const profile=capturePracticeProfile()
  copies.value=listLocalCopies()
  inspectWork()
  if(!props.connected)return
  busy.value=true
  try {
    const result=await request<PrivacyStatus>('/auth/guardian/privacy')
    if (seq!==turn || !practiceProfileIsCurrent(profile)) return
    if(result.acceptedAt) accepted.value='确认时间 '+new Date(result.acceptedAt).toLocaleDateString()+' · '+result.version
    privacy.value=result
    known.value=true
    pending.value=result.pending || ''
  } catch(e){if(seq===turn)error.value=errorMessage(e)}
  finally{if(seq===turn)busy.value=false}
}
async function erase() {
  if(busy.value || confirmText.value!==erasePhrase.value || !props.connected)return
  const family=dialog.value==='family'
  if(privacy.value.needsReview){error.value='请联系服务人员核对清理进度。';return}
  if(subjectMismatch.value || (pending.value && family!==(pending.value==='family')))return
  if(!family && (!props.childId || dialog.value!=='child')) return
  const profile=capturePracticeProfile()
  const child=props.childId
  if(!family && child!==profile.childId){error.value='档案已切换，请重新核对';return}
  const ids=confirmedIds.slice()
  const seq=turn
  const data={scope:family?'family':'child',username:account.value.trim(),password:password.value,
    ...(!family?{childId:child}:{confirmedChildren:ids}),confirmation:confirmText.value}
  password.value=''
  busy.value=true
  error.value=''
  try {
    const result=await request<{erased:boolean;scope:string}>('/auth/guardian/erase',{method:'POST',data})
    if(!result.erased || result.scope!==data.scope)throw new Error('请重新登录核对删除状态。')
    let failed=false
    try{clearPrivateCopies(profile.account,ids,family?undefined:child||undefined)}
    catch {failed=true}
    if(seq===turn && learningSessionIsCurrent(profile.session)) {
      let noLogout=false
      if(!family) await request('/auth/logout',{method:'POST',learningChildId:''}).catch(()=>{noLogout=true})
      if(learningSessionIsCurrent(profile.session)) {
        clearSessionNotice((failed?'服务器已删除，本机清理未完成。请检查本机残留。':family?'已注销家庭账号并撤回授权。':'已删除选中的孩子档案，请重新登录。')+(noLogout?'本机退出尚未获服务器确认，请在另一台设备的家长中心撤销此登录。':''))
        emit('end')
      }
    }
  } catch(e){if(seq===turn)error.value=errorMessage(e)}
  finally{if(seq===turn)busy.value=false}
}
watch(guardianOpen,()=>{wipe();dialog.value='none';busy.value=false})
watch(()=>props.childId,()=>{if(showing.value)resetProfile()})
onUnmounted(leave)

// Keep the verifier above the child picker on phones. Do not allow a Tab
// or Escape event to reach a dialog that is still open underneath it.
let priorFocus:HTMLElement|null=null
function key(event:KeyboardEvent) {
  if (!showing.value || typeof document==='undefined')return
  if(event.key==='Escape'){
    event.preventDefault()
    event.stopPropagation()
    if(!busy.value)close()
  }
  if(event.key!=='Tab')return
  const controls=Array.from(document.querySelectorAll<HTMLElement>('.privacy-body input:not([disabled]), .privacy-body button:not([disabled]), .privacy-body uni-button:not([disabled])'))
    .filter(x=>x.getClientRects().length)
  if(!controls.length)return
  const index=controls.indexOf(document.activeElement as HTMLElement)
  if(index===-1 || (event.shiftKey ? index===0 : index===controls.length-1)){
    event.preventDefault()
    controls[event.shiftKey ? controls.length-1 : 0].focus()
  }
}
watch([showing,dialog],async ([visible])=>{
  if(typeof document==='undefined')return
  if(visible) {
    priorFocus ??= document.activeElement as HTMLElement
    document.addEventListener('keydown',key,true)
    await nextTick()
    if(showing.value)document.querySelector<HTMLElement>('.privacy-body input, .privacy-body button, .privacy-body uni-button')?.focus()
  }else{
    document.removeEventListener('keydown',key,true)
    const trigger=priorFocus
    priorFocus=null
    await nextTick()
    if(!showing.value && trigger?.isConnected) trigger.focus()
  }
})
onUnmounted(()=>{if(typeof document!=='undefined')document.removeEventListener('keydown',key,true)})
function handleBack(){if(!showing.value)return false;if(!busy.value)close();return true}
defineExpose({ logout,leave,handleBack,resetProfile,conceal })
</script>
<template>
  <div class="privacy-centre">
    <button type="button" class="privacy-link" @click="manage">隐私与数据管理</button>
    <button v-if="guardianApproved" type="button" class="privacy-link" @click="leave">结束家长验证</button>
    <div v-if="showing" class="privacy-shade" @keydown.esc="close">
      <div role="dialog" aria-modal="true" :aria-label="title" class="privacy-body">
        <div class="privacy-title">{{title}}</div>
        <template v-if="guardianOpen">
          <p>当前档案为“{{nickname || "当前家庭"}}”，准备{{ guardianAction }}。本页验证最长有效 5 分钟。离开家长中心会重新锁定。</p>
        </template>
        <template v-else-if="dialog==='record'">
          <p v-for="line in privacyNotice" :key="line">{{ line }}</p>
          <p v-if="accepted">{{accepted}}</p>
          <p v-if="pending" role="alert">上次删除未完成 · {{pending==='family'?'整个家庭':(privacy.subject?.nickname||'原档案')+' · '+(privacy.subject?.grade||'')+'年级'}}。已确认清理 {{privacy.roomsDone||0}} / {{privacy.roomsTotal||0}} 个小屋。{{privacy.needsReview?'清理进度异常，请联系服务人员核对。':''}}{{subjectMismatch?'请先切回这位孩子再继续。':'请继续原来的删除操作。'}}</p>
          <template v-if="copies.length">
            <p>{{nickname}}的本机冲突副本 · 只读找回，不会替换在学进度或再次发分。清除本机副本时一并删除。</p>
            <button type="button" class="privacy-secondary" v-for="copy in copies" :key="copy.key" @click="confirmRemove=false;viewing=copy">{{copy.label}} · {{copy.answers.length}} 项 · {{copy.time}}</button>
            <template v-if="viewing">
              <p>{{viewing.time}} · {{viewing.answers.length}} 项。{{confirmRemove ? "移除后不能恢复，点收起可取消。" : ""}}原回答　{{viewing.answers.join(' / ') || '没有已提交的答案'}}</p>
              <button type="button" class="privacy-secondary" @click="confirmRemove=false;viewing=undefined">收起原回答</button>
              <button type="button" class="privacy-secondary" @click="forgetCopy">{{confirmRemove ? "确认移除此副本" : "移除这份本机副本"}}</button>
            </template>
          </template>
          <template v-if="privacy.hasOrders && connected">
            <p>家庭有历史订单，注销前需由管理员核对。申请只提交本家庭编号和时间，不会删除订单或学习记录。</p>
            <p v-if="privacy.ticket" role="status">核对申请 {{privacy.ticket.slice(-8)}} · {{privacy.reviewOutcome || (privacy.seen?'已受理，正在核对':'等待受理')}}{{privacy.reviewClosedAt ? ' · 已于 '+reviewDate(privacy.reviewClosedAt)+' 结束核对' : ''}}，重新打开此页可更新进度。</p>
            <button type="button" v-else class="privacy-secondary" :disabled="busy" @click="submitReview">申请核对历史订单</button>
          </template>
          <p v-if="connected && !known" role="status">{{busy?"正在核对隐私状态…":"状态未确认，暂不允许删除。"}}</p>
          <button type="button" class="privacy-secondary" v-if="connected && !known && !busy" @click="manage">重新核对隐私状态</button>
          <template v-if="connected && known">
            <button type="button" v-if="childId && !subjectMismatch && pending!=='family'" class="privacy-secondary" :disabled="busy" @click="prepareErase('child')">删除孩子档案 · {{nickname}}</button>
            <button type="button" v-if="!pending || pending==='family'" class="privacy-secondary" :disabled="busy || !!privacy.hasOrders" @click="prepareErase('family')">撤回同意并注销家庭账号</button>
          </template>
          <p v-else-if="!connected">{{localOnly?'此为独立离线试用版，记录只在本机。导出后请妥善保管，清除应用数据会移除本机记录。':'当前尚未绑定家庭账号。请在家长中心绑定后管理云端资料。'}}</p>
        </template>
        <template v-else-if="dialog==='leave'">
          <p>本次可清理同一来源下识别到的相片草稿。不同网址或设备的小屋草稿，请先到对应小屋的摄影室核对。</p>
          <p v-if="dirty" class="alarm">这台设备还有{{affected}}。建议取消退出，先完成或同步，再清理。</p>
          <p v-if="!connected">共用设备请清除本机体验身份。清除后无法通过本机体验找回未绑定的档案。想保留进度，请先取消并绑定家庭账号。</p>
          <button type="button" class="privacy-danger" :disabled="busy" @click="exit(true)">{{connected?'清除本机学习副本并退出':'清除本机体验身份并退出'}}</button>
          <button type="button" class="privacy-secondary" :disabled="busy" @click="exit(false)">仅限私人设备 · 保留本机记录退出</button>
        </template>
        <template v-else>
          <p class="alarm">{{dialog==='family'?'将删除这个家庭的全部 '+confirmedIds.length+' 个孩子档案、学习、积分、好友、小屋与作品，并结束全部登录。':'将永久删除“'+nickname+'”的学习记录、积分、小屋、好友和作品。其他孩子保留。'}}</p>
          <p>此操作不可撤销。请先关闭其他设备的小屋。若中断，部分数据可能已经移除，需再执行同一操作。备份和他人已有副本需单独处理。</p>
          <p v-if="dirty" class="alarm">清除范围包含{{affected}}，请先核对。</p>
          <input class="privacy-input erase-phrase" v-model="confirmText" :placeholder="'请输入“'+erasePhrase+'”'" aria-label="确认删除文字" />
        </template>
        <template v-if="guardianOpen || dialog==='family' || dialog==='child'">
          <input class="privacy-input guardian-account" v-model.trim="account" aria-label="验证家庭账号" placeholder="家庭账号" maxlength="32" autocomplete="username" />
          <input class="privacy-input guardian-password" type="password" v-model="password" aria-label="核对家庭密码" placeholder="家庭密码" maxlength="128" autocomplete="current-password" />
          <button v-if="guardianOpen" class="privacy-primary guardian-verify" type="button" :disabled="busy || !account || password.length<10" @click="authorize">{{busy?'验证中…':'确认并继续'}}</button>
          <button v-else class="privacy-danger" type="button" :disabled="busy || !account || password.length<10 || confirmText!==erasePhrase" @click="erase">{{busy?'正在处理，请不要退出…':erasePhrase}}</button>
        </template>
        <p v-if="error" class="alarm" role="alert">{{error}}</p>
        <button type="button" class="privacy-secondary" :disabled="busy" @click="close">{{dialog==='record'?'关闭':'取消'}}</button>
      </div>
    </div>
  </div>
</template>
<style scoped>
.privacy-centre{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:12px 0}
.privacy-centre button{box-sizing:border-box;min-height:44px;cursor:pointer;font-size:15px;line-height:1.5;background:#eff7f3;border:1px solid #cde9df;border-radius:14px;color:#135948;padding:10px 16px;font-weight:600;margin:0;white-space:normal}
.privacy-centre button:disabled{opacity:.58;cursor:default}
.privacy-shade{position:fixed;inset:0;display:flex;justify-content:center;align-items:center;z-index:2500;background:rgba(16,48,43,.52);padding:16px}
.privacy-body{width:100%;max-width:460px;max-height:78vh;max-height:78dvh;box-sizing:border-box;overflow:auto;overscroll-behavior:contain;background:#fffefa;color:#22423e;padding:22px;border-radius:24px;box-shadow:0 20px 60px #143f3826;font-size:15px;line-height:1.65}
.privacy-title{font-size:21px;font-weight:750;margin-bottom:12px}
.privacy-body p,.privacy-body .copy{margin:9px 0}
.privacy-input{display:block;box-sizing:border-box;width:100%;font-size:16px;line-height:1.4;min-height:46px;margin-top:12px;padding:10px 12px;border-radius:12px;border:1px solid #b2d3c9;background:white}
.privacy-body button{display:block;width:100%;margin-top:12px}
.privacy-body button.privacy-primary{background:#086b55;color:white}
.privacy-body button.privacy-danger{background:#9a3d30;border-color:#9a3d30;color:white}
.privacy-body .alarm{color:#a13426}
</style>
