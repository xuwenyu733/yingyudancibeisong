<script setup lang="ts">
import { bookLabel, isStudyBook } from '../utils/learning-copy'
import { weeklyAccuracy } from '../utils/weekly-poster';
import LearningEvidence from '../components/LearningEvidence.vue';
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  bindFamily,
  issueFamilyRecoveryCode,
  updateDailyGoal,
  fetchReminder,
  fetchTextbooks,
  fetchWeekly,
  previewReminder,
  selectChild,
  setReminderEnabled,
  updateChildTextbook,
} from '../api'
import { useSessionStore } from '../stores/session'
import type {
  Child,
  ReminderStatus,
  Textbook,
  WeeklyReport,
} from '../types/api'
import { resolveAvatar } from '../utils/avatar'
import { errorMessage, gradeLabel } from '../utils/format'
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
async function setRoomChat(enabled?: boolean, visitsEnabled?: boolean) {
  const profile = scope.start();
  if (!profile || binding.value || !currentId.value || !loginName.value || loginPassword.value.length < 10) return;
  const childId = currentId.value;
  binding.value = true;
  bindingMessage.value = '';
  try {
    const base = new URL(import.meta.env.VITE_ROOM_API_BASE || import.meta.env.VITE_ROOM_URL || location.origin);
    if (!import.meta.env.VITE_ROOM_API_BASE && !import.meta.env.VITE_ROOM_URL) base.port = '8899';
    if (!/^https?:$/.test(base.protocol) || base.username || base.password) throw new Error('仓鼠屋服务器地址未正确配置');
    const response = await fetch(new URL('/api/v1/room-access/guardian', base), {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + profile.session.token },
      body: JSON.stringify({ username: loginName.value.trim(), password: loginPassword.value, childId, enabled, visitsEnabled }),
    });
    const result = await response.json();
    if (!response.ok || typeof result.enabled !== 'boolean') throw new Error(result.message || '无法读取小屋好友设置');
    if (scope.current(profile)) bindingMessage.value = '私聊' + (result.enabled ? '已开启。' : '已关闭。') + (typeof result.visitsEnabled === 'boolean' ? (' 朋友参观' + (result.visitsEnabled ? '已允许。' : '已暂停。')) : '');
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
    const result = await issueFamilyRecoveryCode(loginName.value.trim(), loginPassword.value);
    if (scope.current(profile)) bindingMessage.value = '请私下保存此一次性恢复码。重新生成会使旧码失效。' + result.recoveryCode;
  } catch (error) {
    if (scope.current(profile)) bindingMessage.value = errorMessage(error);
  } finally {
    if (scope.current(profile)) { loginPassword.value = ''; binding.value = false; }
  }
}

async function connectFamily() {
  const profile = scope.start();
  if (!profile || binding.value) return;
  binding.value = true;
  bindingMessage.value = '';
  try {
    const result = await bindFamily(loginName.value.trim(), loginPassword.value);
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

const goal = ref(10);
const goalLabels = Array.from({ length: 30 }, (_, i) => (i + 1) + ' 个');
const goalSaving = ref(false);
const goalMessage = ref('');
function pickGoal(value: number) {
  if (!goalSaving.value && Number.isInteger(value) && value >= 1 && value <= 30) {
    goal.value = value;
    goalMessage.value = '';
  }
}
async function saveGoal() {
  const owner = scope.start();
  const child = current.value;
  if (!owner || !child || child.id !== owner.childId || goalSaving.value || child.newWordsPerDay === goal.value) return;
  goalSaving.value = true;
  goalMessage.value = '';
  try {
    const saved = await updateDailyGoal(child.id, goal.value);
    if (!scope.current(owner) || current.value?.id !== child.id) return;
    if (saved.id !== child.id || saved.newWordsPerDay !== goal.value) throw new Error('目标没有保存，请重新加载。');
    child.newWordsPerDay = saved.newWordsPerDay;
    goalMessage.value = child.nickname + '的每日目标已更新为 ' + goal.value + ' 个新词。';
    // #ifdef H5
    try { localStorage.setItem('wq-daily-goal-change', String(Date.now())); } catch { /* Server save succeeded. */ }
    // #endif
  } catch (error) {
    if (scope.current(owner)) goalMessage.value = '未能确认保存，请重试。' + errorMessage(error);
  } finally {
    if (scope.current(owner)) goalSaving.value = false;
  }
}
const scope = useGuardianPage(() => {
  goalSaving.value = false;
  goalMessage.value = '';
  children.value = []
  currentId.value = textbookId.value = ''
  books.value = []
  reminderPreview.value = ''
  report.value = reminder.value = null
  loginName.value = loginPassword.value = bindingMessage.value = ''
  testing.value = busy.value = binding.value = false
  errorText.value = notice.value = ''
}, async (family, profile) => {
  const [weekly, reminderStatus, textbookResult] = await Promise.all([
    fetchWeekly(), fetchReminder(), fetchTextbooks(),
  ])
  if (!scope.current(profile)) return
  if ((weekly.child?.id || '') !== profile.childId) throw new Error('周报与当前孩子不一致，请重新加载。')
  children.value = family.items
  currentId.value = profile.childId
  report.value = weekly
  goal.value = current.value?.newWordsPerDay ?? 10;
  reminder.value = reminderStatus
  books.value = textbookResult.items
  textbookId.value = current.value?.textbookId || ''
  avatar.value = resolveAvatar(current.value?.nickname, current.value?.id)
})
const { loading, loadError, load } = scope
onMounted(scope.show)
onUnmounted(scope.hide)

async function onSwitch(event: Event) {
  const profile = scope.start()
  const select = event.target as HTMLSelectElement
  const requested = select.value
  select.value = currentId.value
  if (!profile || busy.value || !requested || requested === currentId.value) return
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
  busy.value = true
  errorText.value = ''
  notice.value = ''
  try {
    await updateChildTextbook(currentId.value, id)
    if (!scope.current(profile)) return
    textbookId.value = id
    notice.value = '学习词书已保存'
  } catch (error) {
    if (!scope.current(profile)) return
    select.value = textbookId.value
    errorText.value = errorMessage(error)
  } finally { if (scope.current(profile)) busy.value = false }
}

async function onToggle(event: Event) {
  const profile = scope.start()
  const target = event.target as HTMLInputElement
  if (!profile || busy.value || !reminder.value) return
  busy.value = true
  errorText.value = ''
  try {
    const result = await setReminderEnabled(target.checked)
    if (!scope.current(profile)) return
    reminder.value = result
    notice.value = result.enabled ? '已开启每日提醒' : '已关闭每日提醒'
  } catch (error) {
    if (!scope.current(profile)) return
    target.checked = !!reminder.value?.enabled
    errorText.value = errorMessage(error)
  } finally { if (scope.current(profile)) busy.value = false }
}

async function testSend() {
  const profile = scope.start()
  if (!profile || testing.value || busy.value) return
  testing.value = true
  reminderPreview.value = ''
  errorText.value = ''
  try {
    const result = await previewReminder()
    if (!scope.current(profile)) return
    reminderPreview.value = result.reason
  } catch (error) {
    if (scope.current(profile)) reminderPreview.value = errorMessage(error)
  } finally {
    if (scope.current(profile)) testing.value = false
  }
}

function logout() {
  session.logout()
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
            <h2>{{ childText }}</h2>
            <span v-if="current" class="tag green">当前孩子</span>
          </div>
          <select
            v-if="gradeBooks.length"
            :value="textbookId" :disabled="busy" aria-label="当前教材"
            class="field compact"
            @change="onTextbookChange"
          >
            <option v-for="book in gradeBooks" :key="book.id" :value="book.id">
              {{ bookLabel(book) }}
            </option>
          </select>
          <p class="muted">切换词书后，已学记录会保留</p>
        </div>
      </div>
      <div class="child-actions">
        <strong v-if="children.length">切换孩子</strong>
        <select
          v-if="children.length"
          :value="currentId" :disabled="busy || children.length < 2" aria-label="切换孩子"
          class="field compact"
          @change="onSwitch"
        >
          <option v-for="child in children" :key="child.id" :value="child.id">
            {{ child.nickname }} · {{ gradeLabel(child.grade) }}
          </option>
        </select>
        <button class="btn line" type="button" @click="router.push('/child')">添加孩子</button>
      </div>
    </div>


    <section v-if="current" class="card daily-target" aria-label="每日新词目标">
      <div class="goal-copy">
        <strong>每日新词目标</strong>
        <p>{{ current.nickname }} 现在每天学 {{ current.newWordsPerDay ?? 10 }} 个新词。复习另算。</p>
      </div>
      <div class="goal-actions">
        <div class="goal-count">
          <button type="button" :disabled="goalSaving || goal <= 1" aria-label="减少一个新词" @click="pickGoal(goal - 1)">−</button>
          <select aria-label="每日新词数量" :disabled="goalSaving" :value="goal" @change="pickGoal(Number(($event.target as HTMLSelectElement).value))">
            <option v-for="(label, i) in goalLabels" :key="i" :value="i + 1">{{ label }}</option>
          </select>
          <button type="button" :disabled="goalSaving || goal >= 30" aria-label="增加一个新词" @click="pickGoal(goal + 1)">＋</button>
        </div>
        <button class="btn goal-save" type="button" :disabled="goalSaving || goal === current.newWordsPerDay" @click="saveGoal">{{ goalSaving ? '保存中…' : '保存目标' }}</button>
      </div>
      <div class="goal-result" role="status" aria-live="polite">{{ goalMessage || '可选 1–30 个。保存后从下一组开始调整，今天学过的词会保留。' }}</div>
    </section>

    <div class="stats-row">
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
    <p class="muted sample">近 7 天 · {{ report?.period?.start }} 至 {{ report?.period?.end }}</p>
    <div class="split">
      <div class="card chart">
        <div class="row">
          <h3>这一周的学习足迹</h3>
          <button class="btn line small" type="button" @click="scope.start() && router.push('/report')">
            查看完整周报
          </button>
        </div>
        <p v-if="report && !report.studiedCount" class="empty-week">近 7 天还没有练习记录。完成一组练习后，就能看到每天的学习足迹。</p>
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
        <label class="toggle">
          <span>每日提醒</span>
          <input type="checkbox" :checked="reminder?.enabled" :disabled="busy || !reminder" @change="onToggle" />
        </label>

        <p class="muted">{{ reminder?.mode === 'mock' ? '本机只演示提醒，不会发送微信消息。' : '微信提醒需要在小程序中授权。' }}</p>
        <div class="row auth">
          <span v-if="reminder?.mode === 'wechat'" class="muted">微信通知{{ reminder?.accepted ? '已授权' : '待授权' }}</span>
          <button class="btn line small" :disabled="testing || busy || !reminder" @click="testSend">
            {{ testing ? '正在预览…' : '测试提醒' }}
          </button>
        </div>
        <p v-if="reminderPreview" class="profile-notice" role="status">{{ reminderPreview }}</p>
      </div>
    </div>

    <LearningEvidence class="family-practice" :report="report" />
    <div v-if="report?.studiedCount" class="card tip">
      <img src="/illustrations/parent-tip.webp" alt="" />
      <div>
        <strong>陪伴小建议</strong>
        <p class="muted">先肯定坚持，再一起复习还没记牢的单词。</p>
      </div>
    </div>

    <details class="card family-practice">
      <summary>换设备时如何找回档案</summary>
      <form class="family-practice-form" @submit.prevent="connectFamily">
        <p class="muted">给当前家庭绑定可在电脑和手机登录的账号。孩子档案和小屋随家庭保留。</p>
        <label>家庭账号 <input v-model.trim="loginName" class="field" required maxlength="32" autocomplete="username" /></label>
        <label>设置密码 <input v-model="loginPassword" class="field" required minlength="10" maxlength="128" type="password" autocomplete="new-password" /></label>
        <button class="btn line" :disabled="binding">绑定当前家庭</button>
        <button class="btn line" type="button" :disabled="binding || !loginName || loginPassword.length < 10" @click="getRecoveryCode">用已有密码生成恢复码</button>
        <div v-if="currentId">
          <p class="muted">管理当前孩子的小屋私聊与朋友参观，请先填写已有的家庭账号和密码。</p>
          <button class="btn line" type="button" :disabled="binding || !loginName || loginPassword.length < 10" @click="setRoomChat()">查看好友权限</button>
          <button class="btn line" type="button" :disabled="binding || !loginName || loginPassword.length < 10" @click="setRoomChat(true)">开启私聊</button>
          <button class="btn line" type="button" :disabled="binding || !loginName || loginPassword.length < 10" @click="setRoomChat(false)">关闭私聊</button>
          <button class="btn line" type="button" :disabled="binding || !loginName || loginPassword.length < 10" @click="setRoomChat(undefined, true)">允许朋友参观</button>
          <button class="btn line" type="button" :disabled="binding || !loginName || loginPassword.length < 10" @click="setRoomChat(undefined, false)">暂停朋友参观</button>
        </div>
        <p v-if="bindingMessage" role="status">{{ bindingMessage }}</p>
      </form>
    </details>

    <button class="btn line" @click="logout">退出登录</button>
    </template>
  </section>
</template>

<style scoped>
.daily-target { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px 18px; }
.goal-copy { display:grid; gap:5px; min-width:0; overflow-wrap:anywhere; font-weight:750; font-size:18px; }
.goal-copy > :last-child,.goal-result { margin:0; color:#466357; font-size:14px; font-weight:400; line-height:1.55; }
.goal-actions,.goal-count { display:flex; align-items:center; gap:10px; }
.goal-count { display:grid; gap:0; grid-template-columns:44px minmax(66px,1fr) 44px; background:#edf8f2; border:1px solid #bddfce; border-radius:16px; overflow:hidden; }
.goal-count button,.goal-count select,.goal-select { margin:0; padding:0; min-width:0; height:44px; line-height:44px; color:#075d4a; font-size:16px; font-weight:700; border:0; background:transparent; text-align:center; cursor:pointer; }
.goal-count select,.goal-select { background:white; }
.goal-count button { width:44px; font-size:21px; }
.goal-count button::after { border:0; }
.goal-actions button:disabled,.goal-actions button[disabled] { opacity:.6; cursor:default; }
.goal-save { min-width:88px; width:auto; min-height:46px; padding:0 13px; margin:0; white-space:nowrap; font-size:15px; }
.goal-result { flex:1 1 100%; font-size:13px; }
@media(max-width:540px){
  .goal-actions { flex:1 1 100%; gap:8px; flex-wrap:wrap; }
  .goal-count { flex:1 1 156px; }
  .goal-save { flex:1 0 86px; }
}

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
@media(max-width:820px){.stats-row{grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;}
.stats-row .stat {display:flex;flex-direction:column;gap:3px;padding:12px 2px;border-radius:16px;}
.stat .num{font-size:23px;}.stat .icon{width:34px;height:34px;font-size:19px;border-radius:11px;}.stat .muted{font-size:12px;}
.bars{gap:4px;}.child {display:grid;grid-template-columns:minmax(0,1fr);}.child-actions{flex-wrap:wrap;}
}
.bar {width:clamp(18px,3vw,34px);background:linear-gradient(#41ba95,#0b826c);border-radius:9px 9px 3px 3px;}
.bar-col{min-width:0;}
</style>
