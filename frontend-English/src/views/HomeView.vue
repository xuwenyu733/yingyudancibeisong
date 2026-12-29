<script setup lang="ts">
import { bookLabel, streakMessage, activityHeight, studyMinutes } from '../utils/learning-copy'
import { batchHint, dailyHeading, pacedGoal, studyAction } from '../utils/today-plan'
import { practiceHome } from '../utils/practice-home'
import { gradeTheme } from '../../../packages/design-system/grade'
import { changedPlan, createContinuityMonitor } from '../utils/continuity';
import { syncPendingPractice } from '../utils/practice-submission'
import LearningHub from '../components/LearningHub.vue';
import type { HubPanel, HubQuery } from '../utils/use-learning-hub';
import { capturePracticeProfile, localPracticeChoices, type PracticeReturn, practiceReturnLabel, practiceProfileIsCurrent, readPractice, readPracticeRecap } from '../utils/practice-storage'
import { reviewPreviewText } from '../utils/practice-recap'
import { studyDay, untilNextStudyDay } from '../utils/study-day'
import { useSessionStore } from '../stores/session'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { fetchChildren, fetchTextbooks, fetchToday, fetchWeekly, fetchWrongWords } from '../api'
import type { Textbook, TodayTask, WeeklyReport } from '../types/api'
import { errorMessage } from '../utils/format'

const task = ref<TodayTask | null>(null)
const showMoreDrafts = ref(false)
watch(() => task.value?.child?.id, () => { showMoreDrafts.value = false })
const hub = ref<InstanceType<typeof LearningHub> | null>(null);
function showHub(panel: HubPanel, id?: string) {
  if (!stillShown(shownPlan)) return;
  hub.value?.show(panel, id);
  void nextTick(() => document.getElementById('learning-hub')?.scrollIntoView({ block: 'start' }));
}
let launching = false;
function startFromHub(query: HubQuery) {
  if (launching || !stillShown(shownPlan)) return;
  launching = true;
  void router.push({ path:'/study', query }).finally(() => { launching = false; });
}
const books = ref<Textbook[]>([])
const weekly = ref<WeeklyReport | null>(null)
const wrongFailed=ref(false), weekFailed=ref(false)
const retrying=ref('')
async function retrySection(section:'week'|'wrong'){
  if(retrying.value)return
  const owner=capturePracticeProfile()
  retrying.value=section
  try{
    if(section==='week'){
      const result=await fetchWeekly()
      if(practiceProfileIsCurrent(owner)&&result.child?.id===owner.childId){weekly.value=result;weekFailed.value=false}
    }else{
      const result=await fetchWrongWords()
      if(practiceProfileIsCurrent(owner)){wrongCount.value=result.items.length;wrongFailed.value=false}
    }
  }catch{/* The original, scoped retry stays visible. */}
  finally{retrying.value=''}
}
const wrongCount = ref<number>()
const errorText = ref('')
const router = useRouter()
const route = useRoute()
watch([hub, () => route.query.section], ([component, section]) => {
  if (!component || (section !== 'review' && section !== 'units')) return
  showHub(section === 'review' ? 'learned' : 'units')
  void router.replace('/home')
}, { flush: 'post' })
const session = useSessionStore()

const isJunior = computed(() => (task.value?.child?.grade || 0) >= 7)
const newToday = computed(() => {
  if (!task.value) return 0
  if (task.value.introducedToday != null) return task.value.introducedToday
  return task.value.newRemaining === undefined
    ? task.value.studiedToday
    : Math.max(0, task.value.dailyLimit - task.value.newRemaining)
})
const progress = computed(() => {
  const limit = dailyGoal.value || 1
  return Math.min(100, Math.round((newToday.value / limit) * 100))
})
const localDraft = ref(readPractice('normal||today|'))
const localChoices = ref(localPracticeChoices())
const lastRecap = ref(readPracticeRecap())
let shownPractice = capturePracticeProfile()
let shownPlan = shownPractice
const nextReview = computed(() => reviewPreviewText(
  task.value ? task.value.nextReview : lastRecap.value?.result.nextReview,
  task.value?.day,
))
function refreshPractice() {
  shownPractice = capturePracticeProfile()
  localDraft.value = readPractice('normal||today|')
  localChoices.value = localPracticeChoices()
  lastRecap.value = readPracticeRecap()
}
const canStart = computed(() => !!localDraft.value || (task.value?.words.length || 0) > 0)
const dueCount = computed(() => task.value?.reviewDue || 0)
const homePractice = computed(() => practiceHome(
  localChoices.value, localDraft.value?.sessionId, dueCount.value > 0, !!errorText.value, lastRecap.value,
))
const currentBook = computed(() => {
  const id = task.value?.textbook?.id
  return books.value.find((item) => item.id === id) || null
})
const routeUnits = computed(() => currentBook.value?.units || [])
watch([routeUnits,()=>task.value?.unit?.id],async ([list,active],[previous,prior])=>{
  if(!active || !list.length || (active===prior && previous?.length))return
  await nextTick()
  const pane=document.querySelector<HTMLElement>('.route-scroll')
  const current=pane?.querySelector<HTMLElement>('.current')
  if(pane && current){
    const rect=current.getBoundingClientRect(),box=pane.getBoundingClientRect()
    if(rect.bottom>box.bottom||rect.top<box.top)pane.scrollTop+=rect.top-box.top-(box.height-rect.height)/2
  }
})
const dailyGoal = computed(() => task.value?.suggestedNew ?? task.value?.dailyLimit ?? 0)
const weeklyCount = computed(() => weekly.value?.studiedCount ?? 0)
const greeting = computed(() => {
  const name = task.value?.child?.nickname || '小朋友'
  return isJunior.value
    ? name + '，今天也进步一点点'
    : `你好，${name}！`
})
const heroTitle = computed(() =>
  isJunior.value ? '按自己的节奏，完成今天的学习' : '今天，去单词森林探险',
)
const ctaLabel = computed(() => homePractice.value.action || studyAction(task.value, localDraft.value))
const weeklyPeak = computed(() => Math.max(1, ...(weekly.value?.daily.map(item => item.count) || [])))
const recentDays = computed(() => {
  const days = weekly.value?.daily.slice(-5) || []
  return days.map((item, index) => ({
    label: item.date.slice(5),
    done: item.count > 0,
    today: index === days.length - 1,
    count: item.count,
  }))
})

let loadVersion = 0
let checkedDay = ''
let dayTimer: number | undefined

const syncLabel = ref('');
const continuity = createContinuityMonitor(() => !document.hidden, value => { syncLabel.value = value; });

function scheduleDayCheck() {
  window.clearTimeout(dayTimer)
  if (!document.hidden) dayTimer = window.setTimeout(checkStudyDay, untilNextStudyDay() + 50)
}

function checkStudyDay() {
  continuity.refresh();
  if (document.hidden) { window.clearTimeout(dayTimer); return }
  if (checkedDay !== studyDay() || !practiceProfileIsCurrent(shownPractice)) void load()
  else scheduleDayCheck()
}

const routeStatus = ref<'loading' | 'ready' | 'failed'>('loading')
let routeRevision = 0;

async function loadRoute(keepCurrent = false) {
  const serial = ++routeRevision;
  const version = loadVersion
  const profile = capturePracticeProfile()
  const current = () => serial === routeRevision && version === loadVersion && practiceProfileIsCurrent(profile)
  if (!keepCurrent) {
    routeStatus.value = 'loading'
    books.value = []
  }
  try {
    const result = await fetchTextbooks()
    if (!current()) return
    books.value = result.items
    routeStatus.value = 'ready'
  } catch {
    if (current() && !keepCurrent) routeStatus.value = 'failed'
  }
}

function load() { return readHome(false); }
function reconnectHome() {
  // Keep the open unit and flipped cards while reconciling the same plan.
  const sameDay = checkedDay === studyDay();
  void readHome(sameDay && !!task.value?.child && !errorText.value &&
    routeStatus.value === 'ready' && practiceProfileIsCurrent(shownPlan));
}

async function readHome(keepCurrent: boolean) {
  continuity.stop();
  const version = ++loadVersion
  checkedDay = studyDay()
  scheduleDayCheck()
  errorText.value = ''
  if (!keepCurrent) {
    task.value = null
    weekly.value = null
    wrongFailed.value=weekFailed.value=false
    wrongCount.value = undefined
  }
  refreshPractice()
  if (navigator.onLine === false) {
    errorText.value = '当前离线。联网后会刷新今日计划。'
    return
  }
  const inView = () => version === loadVersion
  try {
    await fetchChildren()
    if (!inView()) return
    if (keepCurrent && !practiceProfileIsCurrent(shownPlan)) { void load(); return; }
    void loadRoute(keepCurrent)
    const profile = capturePracticeProfile()
    const current = () => inView() && practiceProfileIsCurrent(profile)
    refreshPractice()
    let request = 0
    async function readPlan() {
      const serial = ++request
      const latest = () => inView() && serial === request
      void fetchWeekly().then(result => { if (latest() && current()) {weekly.value=result;weekFailed.value=false} }).catch(()=>{if(latest()&&current())weekFailed.value=true})
      void fetchWrongWords().then(result => { if (latest() && current()) {wrongCount.value=result.items.length;wrongFailed.value=false} }).catch(()=>{if(latest()&&current())wrongFailed.value=true})
      try {
        const today = await fetchToday()
        if (latest() && current()) {
          shownPlan = capturePracticeProfile()
          task.value = today
          errorText.value = ''
          refreshPractice()
        }
      } catch (error) { if (latest()) errorText.value = errorMessage(error) }
    }
    const monitoring = continuity.start(profile, async (settled, manual, plan) => {
      if (!current()) return;
      refreshPractice();
      if (settled || manual || changedPlan(plan, task.value?.child)) {
        await Promise.all([loadRoute(true), readPlan()]);
      }
    });
    if (!monitoring) void syncPendingPractice().then(submitted => {
      if (!current()) return
      refreshPractice()
      if (submitted) { void loadRoute(); void readPlan() }
    })
    await readPlan()
  } catch (error) {
    if (inView()) errorText.value = errorMessage(error)
  }
}

function onStorage(event: StorageEvent) {
  if (!practiceProfileIsCurrent(shownPractice) || event.key === null || event.key === 'wq_token' || event.key === 'wq-daily-goal-change' ||
    event.key === 'wq-practice-recap-v1:' + shownPractice.account + ':' + shownPractice.childId ||
    event.key.startsWith('wq-practice-child:')) void load()
  else refreshPractice()
}

watch(() => [session.token, session.profileVersion], load)
onMounted(() => {
  window.addEventListener('storage', onStorage)
  window.addEventListener('online', reconnectHome)
  window.addEventListener('focus', checkStudyDay)
  document.addEventListener('visibilitychange', checkStudyDay)
  void load()
})
onUnmounted(() => {
  continuity.stop();
  loadVersion++
  window.clearTimeout(dayTimer)
  window.removeEventListener('storage', onStorage)
  window.removeEventListener('online', reconnectHome)
  window.removeEventListener('focus', checkStudyDay)
  document.removeEventListener('visibilitychange', checkStudyDay)
})

function stillShown(profile: typeof shownPractice) {
  if (practiceProfileIsCurrent(profile)) return true
  void load()
  return false
}

function startRecall(days: 7 | 30) {
  if (stillShown(shownPlan)) void router.push({ path: '/study', query: { focus: days === 30 ? 'recall30' : 'recall' } })
}

function startNewBatch() {
  if (task.value?.newBatchSize && stillShown(shownPlan)) void router.push({ path: '/study', query: { focus: 'today' } })
}

function start() {
  if (!stillShown(task.value ? shownPlan : shownPractice)) return
  if (homePractice.value.current) return continuePractice(homePractice.value.current)
  if (!canStart.value) { showHub(task.value?.studiedToday ? 'learned' : 'units'); return; }
  void router.push({ path: '/study', query: { focus: 'today', mode: dueCount.value ? 'review' : undefined } })
}

function continuePractice(entry: PracticeReturn) {
  if (!stillShown(shownPractice)) return;
  // A second tab may have finished or replaced the draft since the last paint.
  const saved = localPracticeChoices().find(item => item.sessionId === entry.sessionId);
  if (!saved) { void load(); return; }
  void router.push({ path: '/study', query: saved.query })
}

function openRecap() {
  if (stillShown(shownPractice) && lastRecap.value) {
    void router.push({ path: '/result', query: { receipt: lastRecap.value.sessionId } })
  }
}
</script>

<template>
  <section class="page page-wide home" :class="gradeTheme(task?.child?.grade)">
    <p v-if="$route.query.oldLink" role="status" class="card">原链接已失效，已返回今日冒险。可从下方继续练习。</p>
    <header class="top">
      <div>
        <h1>{{ greeting }}</h1>
        <p class="muted">{{ heroTitle }}</p>
      </div>
      <div class="top-meta">
        <span class="chip">📅 {{ errorText ? '本机练习' : streakMessage(task?.streak) }}</span>
        <span v-if="weekly" class="chip">📖 近 7 天练习 {{ weeklyCount }} 词次</span>
        <button v-if="syncLabel" type="button" class="parent" @click="continuity.refresh(true)">{{ syncLabel }}</button>
        <router-link class="parent" to="/parent">家长入口</router-link>
      </div>
    </header>

    <aside v-for="entry in homePractice.cards" :key="entry.sessionId" class="card last-practice" aria-label="继续未完成的练习">
      <div>
        <strong class="last-practice-title">{{ entry.title }}</strong>
        <p class="muted last-practice-note">{{ practiceReturnLabel(entry) }}</p>
      </div>
      <button class="btn line" type="button" @click="continuePractice(entry)">{{ entry.waiting ? '查看提交状态' : entry.fresh ? '从第一题开始' : '继续上次练习' }}</button>
    </aside>

    <aside v-if="homePractice.more.length" class="card extra-drafts">
      <button type="button" class="btn line" :aria-expanded="showMoreDrafts" @click="showMoreDrafts = !showMoreDrafts">
        {{ showMoreDrafts ? '收起其他练习' : '其他未完成练习' }}（{{ homePractice.more.length }}）
      </button>
      <template v-if="showMoreDrafts">
        <div class="last-practice" v-for="entry in homePractice.more" :key="entry.sessionId">
          <div><strong>{{ entry.title }}</strong><p class="muted">{{ practiceReturnLabel(entry) }}</p></div>
          <button class="btn line" :aria-label="entry.title + '，' + practiceReturnLabel(entry)" @click="continuePractice(entry)">{{entry.fresh ? '从第一题开始' : '继续练习'}}</button>
        </div>
      </template>
    </aside>
    <aside v-if="lastRecap || nextReview" class="card last-practice" aria-label="上次练习与下次复习">
      <div>
        <p v-if="lastRecap?.evidenceVersion === 2 && lastRecap.corrected.length"><strong>上次自己改对了 {{ lastRecap.corrected.length }} 个词</strong><span> · {{ lastRecap.corrected.slice(0, 3).join('、') }}</span></p>
        <p v-else-if="lastRecap"><strong>{{ homePractice.score }}</strong></p>
        <p v-if="nextReview" class="muted">{{ nextReview }}。</p>
      </div>
      <button v-if="lastRecap" type="button" class="btn line" @click="openRecap">{{ homePractice.recapAction }}</button>
    </aside>

    <div v-if="errorText" class="card">{{ errorText }} <button class="btn line" type="button" @click="load">刷新今日计划</button></div>
    <div v-else-if="task?.needChild" class="card">
      <h2>先给孩子建档</h2>
      <p class="muted">建档后才能开始今日任务。</p>
      <button class="btn" @click="router.push('/child')">创建档案</button>
    </div>

    <p v-else-if="!task" class="card" role="status">正在读取今日任务…</p>
    <div v-else class="board">
      <div class="top-row">
        <div class="card hero wq-lesson-hero">
          <div class="hero-copy">
            <span class="tag green">{{ homePractice.tag || (dueCount ? '今日任务' : task?.textbook ? bookLabel(task.textbook) : '今日任务') }}</span>
            <h2>
              {{
                dailyHeading(task, canStart) || localDraft?.title || (isJunior
                  ? task?.unit?.title || '今日单词练习'
                  : task?.unit?.title || '今天一起学单词')
              }}
            </h2>
            <p class="muted">
              {{ pacedGoal(task) ? '今日建议' : '今日新词目标' }} {{ dailyGoal }}{{ pacedGoal(task) ? ' 个新词' : ' 个' }}，已学 {{ newToday }} 个
            </p>
            <span class="muted" v-if="dueCount">新词进度，复习另外记录</span>
            <div class="progress"><span class="wq-fill" :style="{ width: progress + '%' }" /></div>
            <p v-if="homePractice.current" class="muted batch-hint">{{ practiceReturnLabel(homePractice.current) }}</p>
            <p v-else-if="!localDraft && batchHint(task)" class="muted batch-hint">{{ batchHint(task) }}</p>
            <div class="hero-actions">
              <button class="btn wq-start" @click="start">{{ ctaLabel }}</button>
              <button v-if="dueCount && task?.newBatchSize && !localDraft" class="batch-new" @click="startNewBatch">先学 {{ task.newBatchSize }} 个新词</button>
              <p v-if="canStart && !homePractice.current?.waiting" class="muted motto">预计 {{ studyMinutes(homePractice.current ? homePractice.current.total-homePractice.current.position+1 : dueCount ? Math.min(3,dueCount) : task?.newBatchSize || task?.words.length || 1,homePractice.current?.query.focus,task?.child?.grade) }}</p>
            </div>
          </div>
          <img class="hero-illustration" :src="isJunior ? '/illustrations/home-junior.webp' : '/illustrations/home-primary.webp'" alt="" />
          <div v-if="task?.recallReady || task?.recall30Ready" class="recall-row">
            <p class="muted recall-note">想看还记得多少？可以在复习前先试试，不计分。</p>
              <button v-if="task?.recallReady" class="btn line" @click="startRecall(7)">七天记忆小测 · {{ task.recallReady }} 词{{ (task.recallTotal || 0) > task.recallReady ? '（共 ' + task.recallTotal + ' 词待测）' : '' }}</button>
              <button v-if="task?.recall30Ready" class="btn line" @click="startRecall(30)">三十天记忆小测 · {{ task.recall30Ready }} 词{{ (task.recall30Total || 0) > task.recall30Ready ? '（共 ' + task.recall30Total + ' 词待测）' : '' }}</button>
          </div>
        </div>

        <aside class="card route" :class="{ scenic: routeUnits.length < 3 && !isJunior }">
          <div class="route-title">
            <span>{{ isJunior ? '学习路线' : '我的冒险路线' }}</span>
          </div>
          <div class="route-scroll" tabindex="0" aria-label="单元列表" role="region">
            <ol>
              <li v-for="(unit, index) in routeUnits" :key="unit.id" :class="{ current: task?.unit?.id === unit.id }">
                <button class="route-select" type="button" @click="showHub('units', unit.id)">
                  <span class="dot">{{ unit.order ?? index + 1 }}</span>
                  <span class="unit-details">
                    <strong>{{ unit.title }}</strong>
                    <small>已学 {{ unit.learnedCount || 0 }} / {{ unit.wordCount }} 词{{ unit.unitTest?.status === 'done' ? ' · 已测试' : '' }}</small>
                  </span>
                  <span aria-hidden="true">›</span>
                </button>
              </li>
            </ol>
            <p v-if="routeStatus === 'loading'" role="status" class="muted">正在读取路线…</p>
            <div v-else-if="routeStatus === 'failed' || (task?.textbook && !currentBook)">
              <p role="status" class="muted">{{ canStart ? '路线暂时没加载出来，今天的练习可以照常做。' : '路线暂时没加载出来，请再试一次。' }}</p>
              <button class="btn line" type="button" @click="loadRoute()">重新加载路线</button>
            </div>
            <p v-else-if="!routeUnits.length" class="muted">这本词书暂时没有单元</p>
          </div>
          <button type="button" class="pick-book" @click="showHub('units')">按词书选单元</button>
        </aside>
      </div>

      <LearningHub v-if="task.child" ref="hub" :key="task.child.id" :plan="task" :books="books" :drafts="localChoices" @resume="continuePractice"
        :status="routeStatus" :mistakes="wrongCount" :mistakes-failed="wrongFailed" @retry-mistakes="retrySection('wrong')" @start="startFromHub" @retry="loadRoute" />

      <button v-if="weekFailed" :disabled="!!retrying" class="btn line" @click="retrySection('week')">周报暂未读到，点此重新读取</button>
      <div v-if="isJunior" class="card rhythm">
        <div class="row">
          <div>
            <h3>学习节奏</h3>
            <router-link class="link" to="/report">查看学习周报 ›</router-link>
            <p class="muted">每天的练习词次</p>
          </div>
          <div class="goal-box">
            <strong>近 7 天的练习</strong>
            <span>{{ weekly ? weeklyCount + ' 词次' : '周报暂时无法读取' }}</span>
          </div>
        </div>
        <div v-if="weekly" class="bars" aria-label="近 7 天每天练习的词次">
          <div v-for="item in weekly?.daily || []" :key="item.date" class="bar-col">
            <strong>{{ item.count }}</strong>
            <div class="bar" :style="{ height: activityHeight(item.count, weeklyPeak) }" />
            <span>{{ item.date.slice(5) }}</span>
          </div>
        </div>
      </div>

      <div v-else class="card streak">
        <div class="row">
          <div>
            <h3>每一点努力都算数</h3>
            <p class="muted">{{weekFailed ? '暂时无法读取最近的练习记录' : '最近 '+(recentDays.length || 5)+' 天的学习记录'}}</p>
          </div>
          <router-link class="link" to="/report">查看学习周报 ›</router-link>
        </div>
        <div class="days">
          <div
            v-for="day in recentDays"
            :key="day.label"
            class="day"
            :class="{ done: day.done, today: day.today }"
          >
            <span>{{ day.done ? '✓' : '·' }}</span>
            <small>{{ day.label }}</small>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.extra-drafts{display:grid;gap:12px;margin:12px 0;}
.extra-drafts .last-practice{margin:0;border-top:1px solid #dce9e1;padding-top:12px}
.extra-drafts .btn{white-space:normal;min-height:44px;height:auto}
.recall-row button.btn{height:auto;white-space:normal;line-height:1.45;min-width:0;overflow-wrap:anywhere}

.last-practice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 16px 20px;
}

.last-practice p { margin: 3px 0; overflow-wrap: anywhere; }

.top {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: flex-start;
  margin-bottom: 18px;
}

.top h1 {
  margin: 0;
  font-size: 30px;
}

.top-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  justify-content: flex-end;
}

.parent {
  color: var(--brand-dark);
  font-weight: 750;
}

.board {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
}

.top-row {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(240px, 0.65fr);
  gap: 16px;
  align-items: stretch;
}

.hero {
  margin-bottom: 0;
  min-height: 280px;
  background: linear-gradient(135deg, #fff 0%, #f4fbf7 60%, #fff6e8 100%);
}

.hero h2 {
  font-size: 28px;
  margin-top: 12px;
}

.progress {
  margin: 16px 0 18px;
}

.hero-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  align-items: center;
}

.motto {
  margin: 0;
}

.pick-book {
  margin-top: 12px;
}

.modules {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
}

.module {
  text-align: left;
  margin: 0;
  display: grid;
  gap: 6px;
  cursor: pointer;
}

.module .icon {
  font-size: 28px;
}

.module span {
  color: var(--muted);
  font-size: 13px;
}

.route {
  display: flex;
  flex-direction: column;
  margin-bottom: 0;
  /* Show a short route completely. Longer books remain scrollable. */
  height: auto;
  min-width: 0;
}

.route-title {
  font-weight: 800;
  margin-bottom: 12px;
  flex-shrink: 0;
}

.route-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  max-height: 260px;
  padding-right: 6px;
  scrollbar-width: thin;
}

ol {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 14px;
}

li {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  color: var(--muted);
}

li.current {
  color:var(--ink);
  padding: 10px;
  border-radius: 16px;
  background: var(--brand-soft);
}

.dot {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: #eef3f0;
  font-size: 12px;
}

li.current .dot {
  background: var(--brand);
  color: #fff;
}

li strong {
  display: block;
}

li small {
  color: var(--muted);
}

.days {
  display: flex;
  gap: 14px;
  margin-top: 16px;
}

.day {
  width: 56px;
  height: 72px;
  border-radius: 18px;
  background: #f3f7f5;
  display: grid;
  place-items: center;
  color: var(--muted);
}

.day.done {
  background: var(--brand-soft);
  color: var(--brand-dark);
}

.day.today {
  background: var(--orange-soft);
  color: #934c09;
}

.link {
  color: var(--brand-dark);
  font-weight: 700;
}

.bars {
  display: flex;
  align-items: flex-end;
  gap: 10px;
  height: 120px;
  margin-top: 16px;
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

.bar {
  width: 18px;
  border-radius: 999px;
  background: var(--brand);
}

.goal-box {
  padding: 12px 14px;
  border-radius: 16px;
  background: var(--orange-soft);
  display: grid;
  gap: 4px;
}

.goal-box span {
  color: var(--muted);
  font-size: 13px;
}

@media (max-width: 980px) {
  .top-row {
    grid-template-columns: minmax(0, 1fr);
  }

  .route {
    max-height: none;
  }

  .top {
    flex-direction: column;
  }
}

.hero { display: grid; grid-template-columns: minmax(0,1.3fr) minmax(110px,.7fr); align-items:center; gap:clamp(8px,2vw,26px); }
.hero-illustration { width: 100%; max-height: 250px; object-fit: contain; mix-blend-mode: multiply; }
@media(max-width:700px){ .hero { grid-template-columns:1fr; } .hero-illustration { display:none; } }

.top { align-items:center; }
.top h1 {font-size:clamp(26px,2.2vw,37px);}
.top p {margin:4px 0;}
.top .parent, .pick-book, .link {min-height:40px;display:inline-flex;align-items:center;justify-content:center;}
.parent {padding-inline:12px;border-radius:12px;background:#fff;border:1px solid var(--line);}
.hero {position:relative;
  padding:clamp(22px,2.3vw,36px);grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);gap:14px 0;overflow:hidden;}
.hero h2 {text-wrap:balance;font-size:clamp(26px,2.35vw,42px);color:var(--wq-ink);line-height:1.28;}
.hero .tag {background:#fffefa;color:var(--wq-accent);}
.hero-copy > p {margin:7px 0;text-wrap:balance;}
.hero .progress {margin:12px 0 20px;background:var(--wq-rail);}
.hero-actions {gap:8px 14px;}
.hero-actions .btn {min-height:49px;min-width:min(160px,100%);font-size:17px;}
.hero-illustration {width:116%;margin-inline:-5% -11%;max-height:260px;}
.recall-row {grid-column:1/-1;display:flex;flex-wrap:wrap;gap:10px;margin-top:4px;}
.recall-row .btn {font-size:14px;min-height:42px;padding:8px 14px;background:#ffffffcc;}
.route {padding:21px 20px;position:relative;}
.route.scenic {background:#fff url('/illustrations/trail.svg') center bottom / 100% auto no-repeat;}
.route-title {font-size:18px;}
.route-scroll {padding-right:0;}
.route ol {gap:8px;}
.route li {padding:12px;align-items:center;}
.route li.current {background:#e7f8ed;color:#125543;}
.route .dot {width:32px;height:32px;flex:none;}
.pick-book {align-self:flex-start;font:inherit;font-size:14px;font-weight:700;color:var(--brand-dark);padding:0 12px;border:1px solid #c6e3dc;border-radius:12px;background:#fff;}
.module {min-width:0;padding:20px;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;column-gap:14px;color:var(--ink);border:1px solid #d6e8ef;}
.module .icon {grid-row:1/3;width:54px;height:54px;background:#e7f4ff;border-radius:18px;padding:6px;}
.module:nth-child(2) .icon {background:#f3edff;}
.module:nth-child(3) .icon {background:#fff2db;}
.module::after {content:"";width:8px;height:8px;border:solid #6b8c88;border-width:2px 2px 0 0;transform:rotate(45deg);grid-area:1/3/3/4;}
.module strong {font-size:18px;}
.module:hover {border-color:#7ebdae;background:#fbfffd;}
.streak {display:grid;grid-template-columns:1fr minmax(320px,1fr);align-items:center;gap:14px;}
.streak p, .streak h3 {margin:3px 0;}
.days {margin:0;gap:10px;}
.day {flex:1;min-width:0;}
@media(max-width:1160px) {
  .streak {display:block;}
  .days{margin-top:12px;}
  .module {padding:14px;gap:8px;}
  .module .icon {width:41px;height:41px;}
  .hero-actions .btn {min-width:0;}
  .route.scenic{background-size:100% auto;}
}
@media(max-width:980px) {
  .top {align-items:flex-start;gap:6px;}
  .top-meta {justify-content:flex-start;}
  .route {height:auto; min-height:0;}
  .route.scenic {background-size:165px auto;background-position:right bottom;}
  .route-scroll {margin-bottom:8px;}
}
@media(max-width:700px) {
  .hero {padding:16px;grid-template-columns:minmax(0,1.25fr) minmax(0,.75fr);}
  .hero-illustration {display:block;width:120%;margin:0 -16% 0 -4%;}
  .hero .tag {font-size:11px;}
  .hero-actions .btn {font-size:15px;}
  .top-meta {gap:6px;}
  .chip {padding:8px;font-size:12px;}
  .recall-row .btn {flex:auto;padding-inline:6px;font-size:13px;}
  .modules {grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;}
  .module {display:flex;flex-direction:column;text-align:center;padding:12px 4px;}
  .module::after {display:none;}
  .module strong {font-size:14px;}
  .module span {font-size:12px;}
  .day small {font-size:11px;}
  .days{gap:4px;}
}
.hero.wq-lesson-hero {
  border-color:var(--wq-edge);border-radius:var(--wq-curve);
  background:var(--wq-hero);
}
.route .route-scroll {flex:1 1 auto;}
.route .route-scroll:focus-visible {outline:2px solid var(--wq-accent);outline-offset:2px;}
.route li>div {min-width:0;overflow-wrap:anywhere;}
.route .pick-book {min-height:42px;margin-top:10px;}
.bar-col strong {font-size:13px;color:var(--wq-ink);}
.route ol li {padding:0;}
.route-select{display:flex;gap:12px;align-items:center;text-align:left;color:inherit;background:transparent;border:0;width:100%;font:inherit;min-height:56px;padding:10px;cursor:pointer;border-radius:15px}
.route-select:hover {background:#ebf8ef}
.route-select .unit-details{flex:1;min-width:0;overflow-wrap:anywhere}
.route-select .unit-details small{display:block;color:#46635c}
.route-select > span:last-child{font-size:22px;color:#297760}
.pick-book{cursor:pointer}
.batch-hint,.recall-note {display:block;line-height:1.55;font-size:14px;margin:7px 0;flex-basis:100%;grid-column:1 / -1}
.batch-new {background:#fff;border:1px solid #badccc;padding:9px 15px;border-radius:16px;min-height:44px;color:#116049;font-size:15px;font-weight:700;cursor:pointer;line-height:1.35;margin:0;width:auto}
</style>
