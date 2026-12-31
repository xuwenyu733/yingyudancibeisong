<script setup lang="ts">
import PrivacyCenter from '../components/PrivacyCenter.vue'
import PrivacyNotice from '../components/PrivacyNotice.vue'
const privacyPanel = ref<InstanceType<typeof PrivacyCenter> | null>(null)
const bindingConsent=ref(false)
function confirmRoomPrivacy(chat:boolean) {
  const warning='当前孩子为“'+(current.value?.nickname || '当前档案')+'”。'+(chat?'永久清空该孩子与所有朋友的双方对话？清空后不会自动关闭私聊。':'关闭分享并撤下已分享的装修码和展厅作品？私人相册会保留。')
  if(window.confirm(warning))void setRoomChat(undefined,undefined,chat?undefined:false,chat||undefined)
}

import { bookLabel, isStudyBook } from '../utils/learning-copy'
import { weeklyAccuracy } from '../utils/weekly-poster';
import LearningEvidence from '../components/LearningEvidence.vue';
import { guardianOpen } from '../utils/guardian-access'
import { computed, onMounted, onUnmounted, ref, nextTick, watch } from 'vue'
import { useRouter, onBeforeRouteLeave } from 'vue-router'
import { useFamilyPanels } from '../utils/family-panels'
import {
  bindFamily,
  issueFamilyRecoveryCode,
  previewReminder,
  selectChild,
  updateChildTextbook,
} from '../api'
import { request } from '../api/http'
import { useSessionStore } from '../stores/session'
import type {
  Child,
  ReminderStatus,
  Textbook,
  WeeklyReport,
} from '../types/api'
import { resolveAvatar } from '../utils/avatar'
import { errorMessage, gradeLabel } from '../utils/format'
import { useDailyGoal, notifyPlanChange } from '../utils/daily-goal';
import { useFamilyDevices } from '../utils/family-devices';
import { useGuardianPage } from '../utils/use-guardian-page'
import { learningSessionIsCurrent } from '../utils/learning-session'

const children = ref<Child[]>([])
const currentId = ref('')
const report = ref<WeeklyReport | null>(null)
const reminder = ref<ReminderStatus | null>(null)
const reminderPreview = ref('')
const books = ref<Textbook[]>([])
const textbookId = ref('')
const errorText = ref('')
const testing = ref(false)
const busy = ref(false)
const notice = ref('')
const router = useRouter()
const session = useSessionStore()
const avatar = ref(resolveAvatar())
const loginName = ref('')
const loginPassword = ref('')
const binding = ref(false)
const bindingMessage = ref('')

const privateEpoch = ref(0)
const sensitiveResult = ref(false)
function onBindingToggle(event:Event) {
  if(!(event.currentTarget as HTMLDetailsElement).open) clearCredentials()
}
function clearCredentials() {
  loginPassword.value = bindingMessage.value = ''
  sensitiveResult.value = false
  privateEpoch.value++
}
// #ifdef H5
let privacyDelay: ReturnType<typeof setTimeout> | undefined
function restoreFocus() { clearTimeout(privacyDelay) }
function concealPrivateFields() {
  clearCredentials()
  devicePassword.value = filePassword.value = importPassword.value = ''
  credentialRevision.value++
  privacyPanel.value?.conceal()
}
function loseFocus() { restoreFocus(); privacyDelay = setTimeout(concealPrivateFields, 30000) }
function hiddenCredentials() { if (document.hidden) concealPrivateFields() }
onMounted(() => {
  window.addEventListener('blur', loseFocus)
  window.addEventListener('focus', restoreFocus)
  document.addEventListener('visibilitychange', hiddenCredentials)
})
onUnmounted(() => {
  restoreFocus()
  window.removeEventListener('blur', loseFocus)
  window.removeEventListener('focus', restoreFocus)
  document.removeEventListener('visibilitychange', hiddenCredentials)
})
// #endif
let previewTurn = 0
watch(() => reminder.value?.version, changedReminder)
function changedReminder() {
  previewTurn++
  reminderPreview.value = ''
}
async function setRoomChat(enabled?: boolean, visitsEnabled?: boolean, sharingEnabled?: boolean, clearChat?: boolean) {
  const profile = scope.start();
  if (!profile || binding.value || !currentId.value || !loginName.value || loginPassword.value.length < 10) return;
  const childId = currentId.value;
  binding.value = true;
  bindingMessage.value = '';
  try {
    const result = await request<{enabled:boolean;visitsEnabled?:boolean;sharingEnabled?:boolean;chatCleared?:boolean}>('/auth/guardian/room',{
      method:'POST',learningChildId:childId,data:{username:loginName.value.trim(),password:loginPassword.value,childId,enabled,visitsEnabled,sharingEnabled,clearChat},
    });
    if (typeof result.enabled !== 'boolean') throw new Error('无法读取小屋好友设置');
    if (scope.current(profile)) bindingMessage.value = (result.chatCleared?'已清空私聊。':'') + (typeof result.sharingEnabled === 'boolean' ? (result.sharingEnabled?'好友分享已允许。':'好友分享已关闭。'):'') + '私聊' + (result.enabled ? '已开启。' : '已关闭。') + (typeof result.visitsEnabled === 'boolean' ? (' 朋友参观' + (result.visitsEnabled ? '已允许。' : '已暂停。')) : '');
  } catch (error) {
    if (scope.current(profile)) bindingMessage.value = errorMessage(error);
  } finally {
    if (scope.current(profile)) { loginPassword.value = ''; binding.value = false; }
  }
}

async function getRecoveryCode() {
  const profile = scope.start();
  if (!profile || binding.value || !loginName.value || loginPassword.value.length < 10) return;
  binding.value = true;
  bindingMessage.value = '';
  try {
    const epoch=privateEpoch.value
    const result = await issueFamilyRecoveryCode(loginName.value.trim(), loginPassword.value);
    if (scope.current(profile) && epoch===privateEpoch.value) {
      sensitiveResult.value=true
      bindingMessage.value = '请私下保存此一次性恢复码。重新生成会使旧码失效。' + result.recoveryCode
    }
  } catch (error) {
    const status = (error as {status?:number}).status
    if (scope.current(profile)) bindingMessage.value = (!status || status === 408 || status >= 500)
      ? '没有收到更新结果。旧恢复码可能已失效，请先保持登录，联网后重新生成并保存新码。'
      : errorMessage(error)
  } finally {
    if (scope.current(profile)) { loginPassword.value = ''; binding.value = false; }
  }
}

async function connectFamily() {
  const profile = scope.start();
  if (!profile || connected.value || binding.value) return;
  if (!bindingConsent.value) { bindingMessage.value = '请监护人阅读并同意儿童个人信息保护规则。'; return; }
  binding.value = true;
  bindingMessage.value = '';
  try {
    const result = await bindFamily(loginName.value.trim(), loginPassword.value, bindingConsent.value);
    if (!learningSessionIsCurrent(profile.session)) return;
    if (!result.token || !profile.account || result.user?.id !== profile.account) throw new Error('无法确认家庭账号，请重新登录。');
    const wasShown = scope.current(profile);
    session.setToken(result.token);
    scope.refresh();
    if (wasShown) notice.value = '绑定成功。换设备时用这个家庭账号登录，即可打开当前档案。';
  } catch (error) {
    if (scope.current(profile)) bindingMessage.value = errorMessage(error);
  } finally {
    if (scope.current(profile)) { loginPassword.value = ''; binding.value = false; }
  }
}

const current = computed(() => children.value.find((item) => item.id === currentId.value))
const childText = computed(() =>
  current.value ? `${current.value.nickname} · ${gradeLabel(current.value.grade)}` : '还没有孩子档案',
)
const gradeBooks = computed(() =>
  current.value ? books.value.filter((item) => item.grade === current.value!.grade && isStudyBook(item, current.value!.textbookId)) : [],
)
const maxCount = computed(() => Math.max(1, ...(report.value?.daily.map((item) => item.count) || [1])))
const weekday = new Intl.DateTimeFormat('zh-CN', { weekday: 'short', timeZone: 'Asia/Shanghai' })

function barHeight(count: number) {
  return `${count ? Math.max(3, Math.round((count / maxCount.value) * 120)) : 0}px`
}

const { lockedFile, filePassword, credentialRevision, unlockArchive, chooseArchive, restoreArchive, clearTransfer, transfer, transferMessage, importing, importAccount, importPassword,
  connected, devices, selectedDevice, deviceAccount, devicePassword, deviceNotice, loadingDevices, opened, deviceSelection, devicePasswordVersion,
  closeDevices, collapseDevices, deviceCursor, deviceCount, renaming, aliasText, editAlias, saveAlias, deviceTime, listDevices, selectDevice, cancelRevoke, revokeDevice } = useFamilyDevices(() => scope);

const scope = useGuardianPage(() => {
  privacyPanel.value?.resetProfile()
  closeDevices();
  clearCredentials()
  changedReminder()
  panels.reset();
  resetGoal();
  children.value = []
  currentId.value = textbookId.value = ''
  books.value = []
  reminderPreview.value = ''
  report.value = reminder.value = null
  loginName.value = loginPassword.value = bindingMessage.value = ''
  testing.value = busy.value = binding.value = false
  errorText.value = notice.value = ''
}, async (family, profile) => {
  children.value = family.items
  currentId.value = profile.childId
  resetGoal(current.value);
  panels.start(profile)
  textbookId.value = current.value?.textbookId || ''
  avatar.value = resolveAvatar(current.value?.nickname, current.value?.id)
}, profile => { void panels.revisit(profile) })
const { goal, goalLabels, reviewLimit, reviewLabels, pickReviewLimit, pacing, goalSaving, goalMessage, goalChanged, reviewSummary,
  goalPreview, resetGoal, pickGoal, togglePacing, saveGoal, goalConflict, changedElsewhere, applyRemoteGoal, confirmLeave, askingLeave, decideLeave,
  watchGoal, unwatchGoal } = useDailyGoal(scope, () => current.value, report);
const panels = useFamilyPanels(scope, children, () => current.value, books, reminder, report,
  applyRemoteGoal, () => busy.value || goalSaving.value, updated => {
    textbookId.value = updated.textbookId || ''
    session.profileChanged()
  })
import { syncGoalDialog } from '../utils/dialog-focus';
function askUndo() {
 const name=current.value?.nickname
 if(!name)return
 const selected=current.value?.id
 const message='恢复“'+name+'”上次升年级前的词书和年级？历史记录会保留。'
 if(window.confirm(message)&&current.value?.id===selected)void panels.undoPromotion()
}
// #ifdef H5
watch([askingLeave,guardianOpen],async ([open,verifying])=>{
  await nextTick()
  syncGoalDialog(open&&!verifying,()=>{void decideLeave('stay')})
})
onUnmounted(()=>syncGoalDialog(false,()=>{}))
// #endif
const { subtitle, bookError, reminderError, reminderNotice, weeklyError, planError, promotion, promoting, promotionNotice, nextBooks } = panels
const { loading, loadError, load } = scope
function protectDraft(event: BeforeUnloadEvent) {
  if (goalChanged.value && scope.start()) { event.preventDefault(); event.returnValue = true }
}
onMounted(() => window.addEventListener('beforeunload', protectDraft))
onUnmounted(() => window.removeEventListener('beforeunload',protectDraft))
onBeforeRouteLeave(to => to.path === '/login' ? true : confirmLeave())
onMounted(() => { scope.show(); watchGoal() })
onUnmounted(() => { unwatchGoal(); scope.hide() })

async function onSwitch(event: Event) {
  const profile = scope.start()
  const select = event.target as HTMLSelectElement
  const requested = select.value
  select.value = currentId.value
  if (!profile || busy.value || promoting.value || !requested || requested === currentId.value) return
  if (!await confirmLeave() || !scope.current(profile)) return
  busy.value = true
  errorText.value = ''
  notice.value = ''
  try {
    const result = await selectChild(requested)
    session.profileChanged()
    await load()
    if (scope.start()?.childId === requested) notice.value = '已切换到' + result.child.nickname + '的学习档案'
  } catch (error) {
    if (scope.current(profile)) errorText.value = errorMessage(error)
  } finally {
    if (scope.current(profile)) busy.value = false
  }
}

async function onTextbookChange(event: Event) {
  const profile = scope.start()
  const select = event.target as HTMLSelectElement
  const id = select.value
  if (!profile || !currentId.value || !id || busy.value) return
  if (promoting.value) return
  panels.invalidate()
  busy.value = true
  errorText.value = ''
  notice.value = ''
  try {
    const saved = await updateChildTextbook(currentId.value,id,{fromTextbookId:current.value?.textbookId||''})
    if (!scope.current(profile)) return
    if (!current.value || saved.id !== currentId.value || saved.textbookId !== id) throw new Error('未确认教材，请重新选择。')
    textbookId.value = id
    current.value.textbookId = id
    notifyPlanChange()
    notice.value = '学习词书已保存'
  } catch (error) {
    if (!scope.current(profile)) return
    select.value = textbookId.value
    errorText.value = errorMessage(error)
  } finally { if (scope.current(profile)) busy.value = false }
}

async function saveFamilyReminder(choice:boolean|string) {
  const profile=scope.start()
  if (!profile || busy.value || promoting.value || !reminder.value) return
  busy.value=true
  errorText.value=''
  changedReminder()
  try {
    await panels.saveReminder(choice)
    return scope.current(profile) ? reminder.value : undefined
  } finally { if (scope.current(profile)) busy.value=false }
}
async function onToggle(event:Event) {
  const target=event.target as HTMLInputElement
  const saved=await saveFamilyReminder(target.checked)
  if (saved) target.checked=saved.enabled
}
async function onTime(event:Event) {
  const picker=event.target as HTMLSelectElement
  const saved=await saveFamilyReminder(picker.value)
  if (saved) picker.value=saved.reminderTime || ''
}

async function testSend() {
  if (promoting.value) return
  const profile = scope.start()
  if (!profile || testing.value || busy.value) return
  testing.value = true
  const turn=++previewTurn
  reminderPreview.value = ''
  errorText.value = ''
  try {
    const result = await previewReminder()
    if (turn !== previewTurn) return
    if (!scope.current(profile)) return
    reminderPreview.value = result.reason
  } catch (error) {
    if (scope.current(profile) && turn === previewTurn) reminderPreview.value = errorMessage(error)
  } finally {
    if (scope.current(profile)) testing.value = false
  }
}

async function logout() { if (await confirmLeave()) privacyPanel.value?.logout() }
function finishLogout() {
  session.endLocal()
  void router.push('/login')
}
</script>

<template>
  <section class="page page-wide">
    <header class="head">
      <div>
        <h1>家长中心</h1>
        <p class="muted">每一点进步，都值得被看见</p>
      </div>
      <button class="btn line" type="button" @click="router.push('/home')">返回孩子的学习页</button>
    </header>

    <div v-if="askingLeave && !guardianOpen" class="goal-shade" @keydown.esc="decideLeave('stay')">
      <section class="goal-confirm" role="dialog" aria-modal="true" aria-label="目标尚未保存">
        <span v-if="goalMessage" role="status">{{goalMessage}}</span>
        <h3>目标尚未保存</h3>
        <p>当前选择每天 {{goal}} 个新词，{{ pacing ? '已开启' : '已关闭' }}复习预留。</p>
        <p v-if="current?.reviewLimitPerDay != null && current?.paceWithReviews != null">{{reviewLimit ? '每天最多计入 '+reviewLimit+' 道复习题。' : '复习只做自由巩固，不再计分。'}}</p>
        <p v-if="goalConflict">目标已在别处更新，请继续编辑并核对。</p>
        <button type="button" class="btn" :disabled="goalSaving || goalConflict" @click="decideLeave('save')">保存后离开</button>
        <button type="button" class="btn line" :disabled="goalSaving" @click="decideLeave('discard')">放弃修改</button>
        <button type="button" class="btn line" :disabled="goalSaving" @click="decideLeave('stay')">继续编辑</button>
      </section>
    </div>
    <p v-if="notice && !errorText" role="status" class="profile-notice">{{ notice }}</p>
    <p v-if="errorText" role="alert" class="card">{{ errorText }}</p>

    <div v-if="loading" class="card" role="status">正在读取孩子的档案…</div>
    <div v-else-if="loadError" class="card" role="alert">
      {{ loadError }}
      <button class="btn line" @click="load">重新加载</button>
      <button class="btn line" @click="logout">退出登录</button>
    </div>
    <template v-else>
    <div class="card child">
      <div class="child-main">
        <img :src="avatar" alt="" />
        <div>
          <div class="name-row">
            <h2>{{ current ? subtitle(current) : childText }}</h2>
            <span v-if="current" class="tag green">当前孩子</span>
          </div>
          <select
            v-if="gradeBooks.length"
            :value="textbookId" :disabled="busy || promoting" aria-label="当前教材"
            class="field compact"
            @change="onTextbookChange"
          >
            <option v-for="book in gradeBooks" :key="book.id" :value="book.id">
              {{ bookLabel(book) }}
            </option>
          </select>
          <p v-if="bookError" role="alert">教材暂不可用。{{bookError}} <button class="pill" @click="panels.reloadBooks()">重试教材</button></p>
          <p v-else-if="gradeBooks.length" class="muted">切换词书后，已学记录会保留</p>
          <p v-else-if="current" class="muted">当前年级暂无可用词书，可点刷新档案重试。</p>
        </div>
      </div>
      <div class="child-actions">
        <strong v-if="children.length">切换孩子</strong>
        <select
          v-if="children.length"
          :value="currentId" :disabled="busy || promoting || children.length < 2" aria-label="切换孩子"
          class="field compact"
          @change="onSwitch"
        >
          <option v-for="child in children" :key="child.id" :value="child.id">
            {{ subtitle(child) }}
          </option>
        </select>
        <button class="btn line" type="button" @click="router.push({path:'/child',query:{from:'parent'}})">添加孩子</button>
      </div>
    </div>


    <section v-if="current" class="card promotion">
      <button class="pill" :disabled="busy || promoting" @click="panels.revisit()">刷新档案</button>
      <button class="pill" v-if="nextBooks.length" :disabled="busy || promoting" :aria-expanded="!!promotion" @click="panels.togglePromotion()">
        {{ promotion ? '取消升年级' : '升至' + gradeLabel(current.grade + 1) }}
      </button>
      <button type="button" v-if="current.previousGrade && current.previousBook && !promotion" class="btn line" :disabled="promoting || goalSaving" @click="askUndo">恢复上次年级</button>
      <template v-if="promotion">
        <p>{{ subtitle(current) }} 将升至{{ gradeLabel(current.grade + 1) }}。原来的成绩、待复习词和积分都会保留。误操作可申请恢复上一次年级。</p>
        <select class="field compact" v-model="promotion" aria-label="下一年级教材" :disabled="promoting">
          <option value="select:" disabled>请选择下一年级教材</option>
          <option v-for="item in nextBooks" :key="item.id" :value="item.id">{{bookLabel(item)}}</option>
        </select>
        <button class="btn" :disabled="busy || goalSaving || promoting || promotion==='select:'" @click="panels.promote()">确认升年级</button>
      </template>
      <p role="status" v-if="promotionNotice || planError">{{planError || promotionNotice}}</p>
    </section>
    <section v-if="current" class="card daily-target" aria-label="每日新词目标">
      <div class="goal-copy">
        <strong>每日新词目标</strong>
        <p>{{ current.nickname }} · 每天{{ current.paceWithReviews ? "最多" : "" }} {{ current.newWordsPerDay ?? 10 }} 个新词</p>
      </div>
      <div class="goal-actions">
        <div class="goal-count">
          <button type="button" :disabled="goalSaving || goal <= 1" aria-label="减少一个新词" @click="pickGoal(goal - 1)">−</button>
          <select aria-label="每日新词数量" :disabled="goalSaving" :value="goal" @change="pickGoal(Number(($event.target as HTMLSelectElement).value))">
            <option v-for="(label, i) in goalLabels" :key="i" :value="i + 1">{{ label }}</option>
          </select>
          <button type="button" :disabled="goalSaving || goal >= 30" aria-label="增加一个新词" @click="pickGoal(goal + 1)">＋</button>
        </div>
      </div>
      <div v-if="current.reviewLimitPerDay != null && current.paceWithReviews != null" class="review-goal">
        <div class="review-description">
          <span class="pace-name">每日复习上限</span>
          <span class="pace-summary">已保存 {{ current.reviewLimitPerDay }} 题 · 超出后可自由巩固</span>
        </div>
        <div class="review-count">
          <button type="button" aria-label="少计入一道复习题" :disabled="goalSaving || reviewLimit<=0" @click="pickReviewLimit(reviewLimit-1)">−</button>
          <select aria-label="每日计入的复习题数" :value="reviewLimit" :disabled="goalSaving" @change="pickReviewLimit(Number(($event.target as HTMLSelectElement).value))">
            <option v-for="(label,i) in reviewLabels" :key="i" :value="i">{{ label }}</option>
          </select>
          <button type="button" aria-label="多计入一道复习题" :disabled="goalSaving || reviewLimit>=40" @click="pickReviewLimit(reviewLimit+1)">＋</button>
        </div>
        <span class="review-explain" aria-live="polite">{{ reviewLimit===0 ? '选 0 题后，只做自由巩固。复习不再计入任务、周报或积分。' : '可选 0–40 题。调低上限不会扣回今天的成绩和积分。' }}</span>
      </div>
      <div v-if="current.paceWithReviews != null" class="pace-setting">
        <div class="pace-copy">
          <span class="pace-name">给复习留时间</span>
          <span v-if="reviewSummary" class="pace-summary">{{ reviewSummary }}</span>
        </div>
        <button type="button" class="pace-switch" :class="{ 'pace-on': pacing }" :disabled="goalSaving"
          aria-label="给复习留时间" :aria-pressed="pacing" @click="togglePacing">
          <span class="pace-track" aria-hidden="true"></span>{{ pacing ? '已开' : '已关' }}
        </button>
        <div class="pace-info" aria-live="polite">
          <span v-if="pacing && goalPreview" class="pace-preview">{{ goalPreview }}</span>
          <span v-if="reviewLimit===0">{{ pacing ? "" : "开启后，" }}只巩固期间，首页先建议 1 个新词。仍可按单元学到原目标。</span>
          <span v-else>{{ pacing ? "" : "开启后，" }}首页会按复习量调整新词建议。复习较多时可先只复习，自选单元仍可学到原目标。</span>
        </div>
      </div>
      <div class="plan-actions">
        <span class="plan-summary">{{ goalChanged ? '待保存' : '当前计划' }} · 新词 {{ goal }} 个{{ current.reviewLimitPerDay==null ? '' : ' · 复习最多 '+reviewLimit+' 题' }}</span>
        <button class="btn goal-save" type="button" :disabled="goalSaving || goalConflict || !goalChanged" @click="saveGoal">{{ goalSaving ? '保存中…' : '保存目标' }}</button>
      </div>
      <div v-if="goalConflict" class="goal-result goal-conflict" role="status">
        <span>目标已在别处更新。{{changedElsewhere}}重新读取后，再调整这里的设置。</span>
        <button type="button" class="goal-reload" @click="panels.revisit(undefined,true)">重新读取目标</button>
        <span v-if="goalMessage">{{ goalMessage }}</span>
      </div>
      <div v-else class="goal-result" role="status" aria-live="polite">{{ goalMessage || '每日新词可选 1–30 个。保存后影响当前孩子，已完成的练习保留。' }}</div>
    </section>

    <div v-if="weeklyError" class="card" role="alert">周报暂不可用。{{ weeklyError }} <button class="pill" @click="panels.reloadWeekly()">重新加载</button></div>
    <div v-else-if="!report" class="card" role="status">正在读取周报…</div>
    <div v-if="report" class="stats-row">
      <div class="card stat">
        <div class="icon">📖</div>
        <div class="muted">学习词次</div>
        <div class="num">{{ report?.studiedCount || 0 }}</div>
      </div>
      <div class="card stat">
        <div class="icon">✅</div>
        <div class="muted">答题正确率</div>
        <div class="num">{{ weeklyAccuracy(report) }}</div>
      </div>
      <div class="card stat">
        <div class="icon">📅</div>
        <div class="muted">打卡天数</div>
        <div class="num">{{ report?.activeDays || 0 }} 天</div>
      </div>
    </div>
    <p v-if="report" class="muted sample">近 7 天 · {{ report?.period?.start }} 至 {{ report?.period?.end }}</p>
    <div class="split">
      <div v-if="report" class="card chart">
        <div class="row">
          <h3>这一周的学习足迹</h3>
          <button class="btn line small" type="button" @click="scope.start() && router.push('/report')">
            查看完整周报
          </button>
        </div>
        <p v-if="report && !report.studiedCount" class="empty-week">近 7 天还没有普通练习词次。记忆小测和小屋任务单独统计。</p>
        <div v-else class="bars">
          <div v-for="item in report?.daily || []" :key="item.date" class="bar-col">
            <strong>{{ item.count }}</strong>
            <div class="bar" :style="{ height: barHeight(item.count) }" />
            <span>{{ weekday.format(new Date(item.date + 'T12:00:00+08:00')) }}</span>
          </div>
        </div>
        <div v-if="report?.studiedCount" class="total">合计 {{ report?.studiedCount || 0 }}</div>
      </div>

      <div class="card remind">
        <h3>学习提醒</h3>
        <p v-if="reminderError" role="alert">提醒暂不可用。{{ reminderError }} <button class="pill" @click="panels.reloadReminder()">重试提醒</button></p>
        <p v-else-if="!reminder" role="status">正在读取提醒…</p>
        <template v-else>
        <label class="toggle">
          <span>每日提醒</span>
          <input type="checkbox" :checked="reminder?.enabled" :disabled="promoting || busy || !reminder" @change="onToggle" />
        </label>

        <label class="toggle reminder-time">提醒时间（北京时间）
          <select class="field compact" aria-label="提醒时间" :disabled="promoting || busy || !reminder" :value="reminder?.reminderTime || ''" @change="onTime">
            <option value="">系统默认 20:00</option>
            <option v-for="time in ['19:00','19:30','20:00','20:30','21:00']" :key="time" :value="time">{{ time }}</option>
          </select>
        </label>
        <p class="muted">全家共用。北京时间 {{reminder.reminderTime || "20:00"}} 起检查，22:00 后不再发送。还有孩子未练习时，每天最多提醒一次。</p>
        <p class="muted" v-if="!reminder.enabled || reminder.latestState || reminder.nextGrantDay">{{reminder.enabled ? "" : "当前提醒关闭。"}}{{reminder.latestState || ""}}{{reminder.nextGrantDay ? " 下个可用日期 "+reminder.nextGrantDay : ""}}</p>
        <p v-if="reminderNotice" role="status" class="muted reminder-notice">{{ reminderNotice }}</p>
        <p v-if="reminder.refreshPending" role="status">设置已保存，提醒状态需要重新读取。</p>
        <button v-if="reminder.refreshPending" class="btn line small" :disabled="promoting || busy" @click="panels.reloadReminder()">更新提醒状态</button>
        <p class="muted">{{ reminder?.mode === 'mock' ? '当前仅支持预览，不会发送微信消息。' : '需在小程序授权并由服务端定时检查。' }}</p>
        <div class="row auth">
          <span v-if="reminder?.mode === 'wechat'" class="muted">微信通知{{ reminder?.accepted ? '已授权' : '待授权' }}</span>
          <button class="btn line small" :disabled="testing || promoting || busy || !reminder" @click="testSend">
            {{ testing ? '正在预览…' : '测试提醒' }}
          </button>
        </div>
        <p v-if="reminderPreview" class="profile-notice" role="status">{{ reminderPreview }}</p>
        </template>
      </div>
    </div>

    <LearningEvidence v-if="report" class="family-practice" :report="report" />
    <div v-if="report?.studiedCount" class="card tip">
      <img src="/illustrations/parent-tip.webp" alt="" />
      <div>
        <strong>陪伴小建议</strong>
        <p class="muted">{{report?.wrongTop?.length ? '先肯定坚持，再一起复习还没记牢的单词。' : '今天找个刚学过的词，请孩子换一个场景说句话。'}}</p>
      </div>
    </div>

    <div v-if="connected" class="card family-practice device-panel">
      <strong class="device-heading">家庭账号 · 登录设备</strong>
      <span class="muted">用相同家庭账号登录，选择同一个孩子，就能接着学习。离线答案请在原设备联网后再同步。</span>
      <button type="button" class="btn line" :disabled="loadingDevices" @click="listDevices">{{ loadingDevices ? '请稍候…' : opened ? '刷新登录设备' : '查看登录设备' }}</button>
      <span class="muted" v-if="opened">退出登录不会远程删除已下载的内容。设备丢失时，请同时在家庭电脑解除配对。</span>
      <span v-if="opened && devices.length" class="muted device-list-summary" role="status">
        {{deviceCount===1 ? '目前只有这次登录。' : '已显示 '+devices.length+' / '+deviceCount+' 次登录。'}}同一台设备可以有多次登录，最近使用时间包含同步活动。
      </span>
      <button type="button" class="btn line" v-if="opened" :disabled="loadingDevices" @click="collapseDevices">收起登录设备</button>
      <button type="button" v-if="deviceSelection && deviceCount > 1 && selectedDevice !== 'others'" class="btn line" :disabled="loadingDevices" @click="selectDevice('others')">退出其他所有登录（{{ deviceCount - 1 }}）</button>
      <div v-if="selectedDevice === 'others'" class="device-fields">
        <span>保留当前登录，退出本家庭其他 {{ deviceCount - 1 }} 次登录（包括未展开的记录）。这些设备重新连接时需要登录，未同步练习仍留在原设备。</span>
        <input v-model.trim="deviceAccount" class="field" aria-label="确认家庭账号" placeholder="家庭账号" maxlength="32" />
        <input :key="devicePasswordVersion" v-model="devicePassword" class="field" type="password" autocomplete="current-password" aria-label="验证家庭密码" placeholder="输入密码确认" maxlength="128" />
        <button type="button" class="btn" :disabled="loadingDevices || !deviceAccount || devicePassword.length < 10" @click="revokeDevice">确认只保留当前登录</button>
        <button type="button" class="btn line" :disabled="loadingDevices" @click="cancelRevoke">取消</button>
      </div>
      <div v-for="device in devices" :key="device.id" class="device-row">
        <strong class="device-name">{{ device.alias || device.name }}{{ device.current ? ' · 当前登录' : '' }}</strong>
        <span v-if="device.alias && device.alias!==device.name" class="muted">设备类型 {{ device.name }}</span>
        <span class="muted">登录于 {{ deviceTime(device.createdAt) }} · 最近使用 {{ deviceTime(device.lastSeenAt) }}</span>
        <button v-if="renaming!==device.id" type="button" class="btn line" :disabled="loadingDevices" @click="editAlias(device)">设置设备别称</button>
        <template v-if="renaming===device.id">
          <input v-model.trim="aliasText" class="field" aria-label="家庭内设备别称" placeholder="例如学习平板，勿填真实姓名" maxlength="16" />
          <button type="button" class="btn line" :disabled="loadingDevices" @click="saveAlias">保存别称</button>
          <button type="button" class="btn line" :disabled="loadingDevices" @click="cancelRevoke">取消命名</button>
        </template>
        <button v-if="!device.current && selectedDevice !== device.id" type="button" class="btn line" :disabled="loadingDevices" @click="selectDevice(device.id)">让这次登录退出</button>
        <div v-if="selectedDevice === device.id" class="device-fields">
          <span>仅退出「{{device.alias || device.name}}」的这次登录。原设备上还没同步的内容不会传过来。</span>
          <input v-model.trim="deviceAccount" class="field" aria-label="确认家庭账号" placeholder="家庭账号" maxlength="32" />
          <input :key="devicePasswordVersion" v-model="devicePassword" class="field" type="password" autocomplete="current-password" aria-label="验证家庭密码" placeholder="输入密码确认" maxlength="128" />
          <button type="button" class="btn" :disabled="loadingDevices || !deviceAccount || devicePassword.length < 10" @click="revokeDevice">确认退出这次登录</button>
          <button type="button" class="btn line" :disabled="loadingDevices" @click="cancelRevoke">取消</button>
        </div>
      </div>
      <button type="button" class="btn line" v-if="deviceCursor" :disabled="loadingDevices" @click="listDevices(true)">更多登录记录（共 {{deviceCount}} 项）</button>
      <span v-if="deviceNotice" role="status">{{ deviceNotice }}</span>
    </div>
    <div v-if="connected" class="card family-practice device-panel">
      <span class="device-heading">把旧离线版的学习记录带过来</span>
      <span class="muted">在旧离线版的家长中心导出学习文件，选择后先核对。会另建档案，保留旧档和当前账号的记录。</span>
      <button type="button" class="btn line" :disabled="importing" @click="chooseArchive">选择离线学习文件</button>
      <div v-if="lockedFile" class="device-fields">
        <input :key="'archive-key-'+credentialRevision" :disabled="importing" v-model="filePassword" class="field" type="password" autocomplete="off" aria-label="迁移口令" placeholder="请输入迁移口令" maxlength="128" />
        <button type="button" class="btn" :disabled="importing || filePassword.length < 10" @click="unlockArchive">在本机解锁</button>
        <button type="button" class="btn line" @click="clearTransfer">取消</button>
      </div>
      <div v-if="transfer" class="device-fields">
        <span>{{ transfer.nickname }} · {{ transfer.grade }} 年级 · 已学 {{ transfer.count }} 词</span>
        <span class="muted">{{transfer.summary}}</span>
        <span class="muted">迁入教材、目标、复习进度和错词。未完成的练习、成绩、积分和小屋相册仍留在旧版。请家长核对接收档案的家庭账号。</span>
        <input v-model.trim="importAccount" class="field" aria-label="接收档案的家庭账号" placeholder="家庭账号" maxlength="32" />
        <input :key="'archive-confirm-'+credentialRevision" :disabled="importing" v-model="importPassword" class="field" type="password" autocomplete="current-password" aria-label="迁移确认密码" placeholder="输入家庭密码确认" maxlength="128" />
        <button type="button" class="btn" :disabled="importing || !importAccount || importPassword.length < 10" @click="restoreArchive">{{ importing ? '正在核对记录…' : transfer.count ? '确认迁入新档案' : '只迁入档案设置' }}</button>
        <button type="button" class="btn line" :disabled="importing" @click="clearTransfer">取消</button>
      </div>
      <span v-if="transferMessage" role="status">{{ transferMessage }}</span>
    </div>
    <details class="card family-practice" @toggle="onBindingToggle">
      <summary>{{ connected ? '家庭账号恢复与小屋权限' : '换设备时如何找回档案' }}</summary>
      <form class="family-practice-form" @submit.prevent="connectFamily">
        <p v-if="connected" class="muted">已登录家庭账号。换设备时使用同一个账号和密码，选择同一个孩子。需要更新恢复码或调整权限时，请在下方验证身份。</p>
        <p v-else class="muted">给当前家庭绑定可在电脑和手机登录的账号。孩子档案和小屋随家庭保留。</p>
        <label>家庭账号 <input :disabled="binding" v-model.trim="loginName" class="field" required maxlength="32" autocomplete="username" /></label>
        <label>{{ connected ? '家庭密码' : '设置密码' }} <input :key="privateEpoch" :disabled="binding" v-model="loginPassword" class="field" required minlength="10" maxlength="128" type="password" :autocomplete="connected ? 'current-password' : 'new-password'" /></label>
        <PrivacyNotice v-if="!connected" v-model="bindingConsent" />
        <button v-if="!connected" class="btn line" :disabled="binding">绑定当前家庭</button>
        <p class="muted">生成新恢复码会使旧码失效。获取后请先私下保存，收起面板或离开页面会清除显示。</p>
        <button class="btn line" type="button" :disabled="binding || !loginName || loginPassword.length < 10" @click="getRecoveryCode">用已有密码生成恢复码</button>
        <div v-if="connected && currentId">
          <p class="muted">家长验证后可修改小屋权限。好友分享最多 7 天，关闭即撤下。私聊最多 30 天，关闭后无法读写，清空记录请单独操作。</p>
          <button class="btn line" type="button" :disabled="binding || !loginName || loginPassword.length < 10" @click="setRoomChat()">查看好友权限</button>
          <button class="btn line" type="button" :disabled="binding || !loginName || loginPassword.length < 10" @click="setRoomChat(true)">开启私聊</button>
          <button class="btn line" type="button" :disabled="binding || !loginName || loginPassword.length < 10" @click="setRoomChat(false)">关闭私聊</button>
          <button class="btn line" type="button" :disabled="binding || !loginName || loginPassword.length < 10" @click="setRoomChat(undefined, true)">允许朋友参观</button>
          <button class="btn line" type="button" :disabled="binding || !loginName || loginPassword.length < 10" @click="setRoomChat(undefined, false)">暂停朋友参观</button>
          <button type="button" class="btn line" :disabled="binding || !loginName || loginPassword.length < 10" @click="setRoomChat(undefined, undefined, true)">开启好友分享</button>
          <button type="button" class="btn line" :disabled="binding || !loginName || loginPassword.length < 10" @click="confirmRoomPrivacy(false)">关闭并撤下分享</button>
          <button type="button" class="btn line" :disabled="binding || !loginName || loginPassword.length < 10" @click="confirmRoomPrivacy(true)">清空孩子全部私聊</button>
        </div>
        <p v-if="bindingMessage" role="status">{{ bindingMessage }}</p>
        <button type="button" class="btn" v-if="sensitiveResult" @click="clearCredentials">已保存，隐藏恢复码</button>
      </form>
    </details>

    <button class="btn line" @click="logout">退出登录</button>
    </template>
    <PrivacyCenter ref="privacyPanel" :connected="connected" :child-id="currentId" :nickname="current?.nickname" :ids="children.map(c=>c.id)" @end="finishLogout" />
  </section>
</template>

<style scoped src="../../../packages/design-system/parent-goal.css"></style>
<style scoped>
.device-panel, .device-row, .device-fields { display:flex; flex-direction:column; gap:10px; align-items:stretch; }
.device-panel .device-heading { font-weight:800; font-size:18px; }
.device-name { font-weight:700; }
.device-row { padding:12px 0; border-top:1px solid rgba(24,108,91,.15); }
.device-panel .field { box-sizing:border-box; width:100%; min-width:0; }
.device-panel .btn { align-self:flex-start; margin:0; }


.head {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: flex-start;
  margin-bottom: 16px;
}

.head h1 {
  margin: 0;
  font-size: 32px;
}

.child {
  display: flex;
  justify-content: space-between;
  gap: 18px;
  flex-wrap: wrap;
  align-items: center;
}

.child-main {
  display: flex;
  gap: 16px;
  align-items: center;
}

.child-main img {
  width: 72px;
  height: 72px;
  border-radius: 50%;
  object-fit: cover;
}

.name-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.name-row h2 {
  margin: 0;
}

.field.compact {
  margin-top: 10px;
  width: min(320px, 100%);
  height: 42px;
}

.profile-notice { color: var(--brand-dark); }
.child-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  align-items: center;
}

.stats-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
}

.stat {
  margin-bottom: 0;
}

.stat .icon {
  font-size: 24px;
}

.sample {
  margin: 10px 0 14px;
}

.split {
  display: grid;
  grid-template-columns: 1.3fr 0.7fr;
  gap: 14px;
  align-items: start;
}

.small {
  height: 40px;
  padding: 0 14px;
  box-shadow: none;
}

.bars {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  height: 180px;
  margin-top: 18px;
  gap: 8px;
}

.bar-col {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  color: var(--muted);
  font-size: 12px;
}

.bar-col strong {
  color: var(--ink);
  font-size: 13px;
}

.bar {
  width: 18px;
  border-radius: 999px;
  background: var(--brand);
}

.total {
  margin-top: 14px;
  display: inline-flex;
  padding: 8px 12px;
  border-radius: 12px;
  background: var(--brand-soft);
  color: var(--brand-dark);
  font-weight: 750;
}

.toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 16px 0;
  font-weight: 700;
}

.label {
  display: block;
  font-weight: 750;
}

.auth {
  margin-top: 16px;
}

.tip {
  display: flex;
  gap: 14px;
  align-items: center;
  background: linear-gradient(90deg, #fff 0%, #f5fbf8 100%);
}

.tip img {
  width: 56px;
  height: 56px;
  border-radius: 16px;
  object-fit: cover;
}

.tip .muted {
  margin: 4px 0 0;
}


@media (max-width: 960px) {
  .child,
  .split,
  .stats-row,
  .head {
    display: grid;
    grid-template-columns: 1fr;
  }
}

.child-actions { flex: 1 1 210px; justify-content: flex-end; }
.child-actions select { width: min(100%,320px); flex: 0 1 320px; margin: 0; padding-right: 28px; }
.child .child-actions select {min-width:min(100%,255px);}
.name-row {flex-wrap:wrap;overflow-wrap:anywhere;}
.child-main > div {min-width:0;}
.child-main img {flex:none;}
.empty-week {margin:18px 0 8px;line-height:1.7;color:#48616a;}
details.family-practice summary {cursor:pointer;min-height:44px;line-height:1.5;padding:10px 0;color:#075e4e;font-weight:700;}
.child-main > div { min-width:0; }
@media(max-width:600px){.child-main {align-items:flex-start;}.child-main img {width:42px;height:42px;}.child-actions {justify-content:flex-start;}.name-row {flex-wrap:wrap;}}

.family-practice { margin-bottom: 16px; }
.family-practice-form { display: grid; gap: 10px; margin-top: 12px; }
.family-practice-form .field { display: block; max-width: 360px; width: 100%; }
.head {align-items:center;flex-wrap:wrap;}
.head p {margin:4px 0;}
.child {background:linear-gradient(115deg,#e2f8ee,#fffdf6);border-color:#c7e4da;gap:12px;}
.child-main,.child-actions {min-width:0;}
.child-main p {margin:8px 0 0;}
.child-main img {box-shadow:0 0 0 5px #fff;}
.child .field {background:#fff;min-width:0;max-width:100%;}
.child-actions {align-items:center;gap:10px;}
.stats-row .stat {display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 14px;align-items:center;}
.stat .icon {grid-row:1/3;display:grid;place-items:center;width:50px;height:50px;background:#e5f1ff;border-radius:15px;}
.stat:nth-child(2) .icon {background:#dbf7ea;}
.stat:nth-child(3) .icon {background:#f3eafb;}
.stat .num {color:#116653;font-size:clamp(25px,2vw,35px);}
.toggle input {accent-color:var(--brand);width:22px;height:22px;}
.reminder-time { flex-wrap:wrap; gap:8px; }
.reminder-time select { width:auto; max-width:100%; }
@media(max-width:820px){.stats-row{grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;}
.stats-row .stat {display:flex;flex-direction:column;gap:3px;padding:12px 2px;border-radius:16px;}
.stat .num{font-size:23px;}.stat .icon{width:34px;height:34px;font-size:19px;border-radius:11px;}.stat .muted{font-size:12px;}
.bars{gap:4px;}.child {display:grid;grid-template-columns:minmax(0,1fr);}.child-actions{flex-wrap:wrap;}
}
.bar {width:clamp(18px,3vw,34px);background:linear-gradient(#41ba95,#0b826c);border-radius:9px 9px 3px 3px;}
.bar-col{min-width:0;}
</style>
