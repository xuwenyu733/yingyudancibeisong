<script setup lang="ts">
import { activityLabel, takeCourseActivity, type RoomActivity, recordRoomReport, roomActivity, roomTaskCompleted, syncRoomEvidence } from '../utils/room-lesson'
import { capturePracticeProfile, practiceProfileIsCurrent, readPracticeRecap, type PracticeProfile } from '../utils/practice-storage'
import { validPracticeReceipt } from '../utils/practice-recap'
import LearningShop from '../components/LearningShop.vue'
import TaskBoard from '../components/TaskBoard.vue'
import { useRoute, useRouter } from 'vue-router'
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
const route = useRoute()
const router = useRouter()
const sharedDesign = computed(() => typeof route.query.design === 'string' &&
  /^(?:\d{4}|s[0-9a-f]{24})$/.test(route.query.design) ? route.query.design : '')
const loading = ref(false)
const catalog = ref<InstanceType<typeof LearningShop>>()
const dashboard = ref<InstanceType<typeof TaskBoard>>()
const errorText = ref('')
const roomUrl = ref('')
const frame = ref<HTMLIFrameElement>()
const enter = ref<HTMLButtonElement>()
const closeButton = ref<HTMLButtonElement>()
let pending: AbortController | undefined
let roomOrigin = ''
let boundChild = ''
let boundProfile: PracticeProfile | undefined
const courseActivity = ref<RoomActivity>()
const requestedActivity = computed(() => courseActivity.value ?? roomActivity(route.query.activity))
const returnReceipt = computed(() => !sharedDesign.value && requestedActivity.value &&
  validPracticeReceipt(route.query.returnReceipt) ? route.query.returnReceipt : undefined)
const enterLabel = computed(() => {
  if (loading.value) return '正在连接小屋…'
  if (sharedDesign.value) return '在我的小屋查看好友装修'
  if (!requestedActivity.value) return '进入我的小屋'
  return roomTaskCompleted(requestedActivity.value) ? '回看小屋任务' : activityLabel(requestedActivity.value)
})
const reportStatus = ref('')
let stopReport: (() => void) | undefined
const slowEntry = ref(false)
let entryTimer: number | undefined

function clearEntryHint() {
  if (entryTimer !== undefined) window.clearTimeout(entryTimer)
  entryTimer = undefined
  slowEntry.value = false
}

function detachRoom() {
  stopReport?.()
  stopReport = undefined
  clearEntryHint()
  pending?.abort()
  pending = undefined
  loading.value = false
  roomUrl.value = ''
  boundChild = ''
  boundProfile = undefined
  reportStatus.value = ''
}

function checkRoomProfile() {
  if (!boundProfile || practiceProfileIsCurrent(boundProfile)) return
  detachRoom()
  courseActivity.value = undefined
  errorText.value = '档案已切换，之前的小屋已关闭。请重新进入自己的小屋。'
  if (!capturePracticeProfile().session.token) void router.replace('/login')
  else if (requestedActivity.value || sharedDesign.value) void router.replace('/partner')
  void nextTick(() => enter.value?.focus())
}

async function openRoom() {
  if (loading.value) return
  loading.value = true
  errorText.value = ''
  const controller = new AbortController()
  pending = controller
  const timeout = window.setTimeout(() => controller.abort(), 12000)
  try {
    const base = new URL(import.meta.env.VITE_ROOM_URL || location.origin)
    if (!import.meta.env.VITE_ROOM_URL) { base.port = '8899'; base.pathname = '/' }
    if (!/^https?:$/.test(base.protocol) || base.username || base.password) throw new Error('小屋地址设置有误')
    roomOrigin = base.origin
    const profile = capturePracticeProfile()
    boundProfile = profile
    const { token } = profile.session
    if (!token) throw new Error('请先登录学习账号，再进入仓鼠屋')
    const selected = profile.childId
    const activity = requestedActivity.value
    const response = await fetch(new URL('/api/v1/room-access/ticket', base), {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ childId: selected || undefined }), signal: controller.signal,
    })
    const data = await response.json().catch(() => null)
    if (pending !== controller) return
    if (!practiceProfileIsCurrent(profile)) throw new Error('档案刚发生切换，请重新打开小屋。')
    if (response.status !== 200 || typeof data?.ticket !== 'string' || !/^[a-f0-9]{64}$/.test(data.ticket) ||
        typeof data.childId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(data.childId)) {
      const message = typeof data?.message === 'string' && data.message.trim()
      throw new Error(message ? data.message.trim().slice(0, 240) : '暂时无法进入小屋，请稍后重试')
    }
    base.searchParams.set('host', '1')
    // Skip the cached entry from the previous cache-first room worker.
    base.searchParams.set('roomShell', '19')
    base.searchParams.set('roomApi', base.origin)
    if (sharedDesign.value) base.searchParams.set('design', sharedDesign.value)
    else if (activity) base.searchParams.set('activity', activity)
    if (selected && selected !== data.childId) throw new Error('档案刚发生切换，请重新打开小屋。')
    boundChild = data.childId
    const recap = returnReceipt.value ? readPracticeRecap(returnReceipt.value) : null
    const wordId = activity && recap?.childId === boundChild && recap.roomActivity === activity ? recap.roomWordId : undefined
    const roomWord = wordId && /^pep-g[1-9](?:[ab](?:-classic|-start)?|-all)-v1-u\d{2}-w\d{3}$/.test(wordId) ? wordId : ''
    base.hash = new URLSearchParams({ roomTicket: data.ticket, roomChild: boundChild, ...(roomWord ? {roomWord} : {}), ...(data.rewardPending === true ? { roomPending: "1" } : {}) }).toString()
    roomUrl.value = base.href
    // An iframe load event also fires for network errors. Wait for the room's own startup message.
    entryTimer = window.setTimeout(() => { slowEntry.value = true }, 12000)
    await nextTick()
    closeButton.value?.focus()
  } catch (error) {
    if (pending !== controller) return
    errorText.value = error instanceof Error && error.name !== 'AbortError' && !(error instanceof TypeError)
      ? error.message : '暂时连不上小屋。请检查网络，再点一次进入。'
  } finally {
    window.clearTimeout(timeout)
    if (pending === controller) { pending = undefined; loading.value = false }
  }
}

function reconnectRoom() {
  checkRoomProfile()
  if (!boundProfile || !slowEntry.value) return
  detachRoom()
  void openRoom()
}

async function closeRoom() {
  checkRoomProfile()
  if (!boundProfile) return
  detachRoom()
  if (courseActivity.value) {
    const previous = router.options.history.state.back
    if (typeof previous === 'string' && router.resolve(previous).path === '/partner/tasks') router.back()
    else await router.replace('/partner/tasks')
    return
  }
  const receipt = returnReceipt.value
  if (receipt && readPracticeRecap(receipt)) {
    const back = router.options.history.state.back
    const previous = typeof back === 'string' ? router.resolve(back) : null
    if (previous?.path === '/result' && previous.query.receipt === receipt) router.back()
    else await router.replace({ path: '/result', query: { receipt, activity: requestedActivity.value } })
    return
  }
  await nextTick()
  enter.value?.focus()
}
function receive(event: MessageEvent) {
  if (!boundProfile || !practiceProfileIsCurrent(boundProfile) ||
      event.origin !== roomOrigin || event.source !== frame.value?.contentWindow ||
      event.data?.protocolVersion !== 1 || event.data?.type !== 'event') return
  if (event.data.event === 'room-access-exit') { void closeRoom(); return }
  if (['room-surface-ready', 'host-credits-applied', 'room-lesson-completed', 'room-recovery-shown'].includes(event.data.event)) clearEntryHint()
  if (event.data.event === 'room-lesson-completed') {
    // The entry activity chooses the first lesson only. Children can switch
    // to another registered activity without leaving this verified frame.
    stopReport?.()
    stopReport = recordRoomReport(event.data.detail, boundChild, message => {
      reportStatus.value = message
    })
  }
}
onMounted(() => {
  window.addEventListener('message', receive)
  window.addEventListener('storage', checkRoomProfile)
  window.addEventListener('focus', checkRoomProfile)
  window.addEventListener('pageshow', checkRoomProfile)
  document.addEventListener('visibilitychange', checkRoomProfile)
  void syncRoomEvidence()
  // Only consume an explicit result-page action once. Reloads and shared URLs stay on the lobby.
  const state = window.history.state
  if (state?.openCourse) {
    window.history.replaceState({ ...state, openCourse: null }, '')
    courseActivity.value = takeCourseActivity()
    if (courseActivity.value) void openRoom()
    else errorText.value = '档案或任务已更新，请重新打开任务列表。'
  } else if (state?.reopenHouse === capturePracticeProfile().childId && state.reopenHouse) {
    window.history.replaceState({ ...state, reopenHouse: null }, '')
    void openRoom()
  } else if (state?.openRoomForReceipt) {
    window.history.replaceState({ ...state, openRoomForReceipt: null }, '')
    const receipt = returnReceipt.value
    if (receipt && state.openRoomForReceipt === receipt &&
        readPracticeRecap(receipt)?.roomActivity === requestedActivity.value) {
      void openRoom()
    }
  }
})
onUnmounted(() => {
  detachRoom()
  window.removeEventListener('message', receive)
  window.removeEventListener('storage', checkRoomProfile)
  window.removeEventListener('focus', checkRoomProfile)
  window.removeEventListener('pageshow', checkRoomProfile)
  document.removeEventListener('visibilitychange', checkRoomProfile)
})
</script>

<template>
  <section v-if="!roomUrl" class="page">
    <header class="head"><h1>我的伙伴</h1></header>
    <div class="card hero">
      <div>
        <div class="tag green">伙伴小屋</div>
        <h2>回家看看你的伙伴</h2>
        <p class="muted">学习奖励会同步为小屋积分，用来换家具、换伙伴。小屋签到和学习商城签到分开计算。</p>
        <div class="actions">
          <button ref="enter" class="btn" type="button" :disabled="loading" @click="openRoom">{{ enterLabel }}</button>
          <router-link class="btn line task-entry" to="/partner/tasks">任务列表</router-link>
        </div>
        <p v-if="errorText" role="alert" class="muted">{{ errorText }}</p>
      </div>
      <img src="/illustrations/forest-house.svg" alt="" />
    </div>
    <div class="paths" aria-label="小屋玩法">
      <article><img alt="" src="/illustrations/cabin.svg" /><div><h3>布置房间</h3><p class="muted">进屋点「装修」，试着给沙发换个位置。</p></div></article>
      <article><img alt="" src="/illustrations/story-book.svg" /><div><h3>陪伴伙伴</h3><p class="muted">点「找互动」，看看这层楼有哪些家具能用。</p></div></article>
      <article><img alt="" src="/illustrations/trail.svg" /><div><h3>邀请朋友</h3><p class="muted">点「邀好友」，邀请已经添加的朋友来参观。</p></div></article>
    </div>
    <LearningShop ref="catalog" @purchase="dashboard?.reload()" @wallet-read="dashboard?.checkWallet($event)" />
    <TaskBoard ref="dashboard" v-if="!loading" @balance-change="catalog?.onBalanceChange($event)" />
  </section>
  <section v-else class="room-stage" aria-label="我的伙伴小屋">
    <header>
      <button ref="closeButton" class="pill" @click="closeRoom">{{ courseActivity ? '‹ 返回任务列表' : returnReceipt ? '‹ 返回练习结果' : '‹ 返回伙伴页' }}</button>
      <strong v-if="!slowEntry">我的伙伴小屋</strong>
      <template v-else>
        <span role="status" class="muted">小屋还没显示？</span>
        <button class="pill" @click="reconnectRoom">重新连接</button>
      </template>
      <router-link v-if="!courseActivity" class="pill task-entry" to="/partner/tasks?via=room">任务列表</router-link>
      <span v-if="reportStatus" role="status" class="muted">{{ reportStatus }}</span>
    </header>
    <iframe ref="frame" :src="roomUrl" title="我的学习小屋" allow="autoplay" allowfullscreen />
  </section>
</template>
<style scoped>
.head {
  margin-bottom: 18px;
}

.hero {
  display: grid;
  grid-template-columns: 1.2fr 0.8fr;
  gap: 24px;
  align-items: center;
  min-height: 320px;
  background:
    linear-gradient(135deg, #fff 0%, #f3fbf7 55%, #fff8ea 100%);
}

.hero img {
  width: min(100%, 280px);
  justify-self: end;
  border-radius: 24px;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 20px;
}

@media (max-width: 860px) {
  .hero {
    grid-template-columns: 1fr;
  }

  .hero img {
    justify-self: start;
  }
}
.hero img { mix-blend-mode: multiply; }
.room-stage { position:fixed; inset:0; z-index:30; background:#f5f0e6; display:grid;grid-template-rows:auto minmax(0,1fr); }
.room-stage iframe { width:100%; height:100%; border:0; }
.hero {position:relative;overflow:hidden;min-height:clamp(350px,46vh,520px);padding:clamp(24px,4vw,66px);
  grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px;
  background:radial-gradient(ellipse at 90% 90%,#d6efa7,transparent 46%),linear-gradient(125deg,#fffbea,#d9f7eb);border-color:#cbe5d6;}
.hero img {width:100%;max-width:510px;justify-self:center;mix-blend-mode:normal;}
.hero h2 {font-size:clamp(26px,3vw,46px);line-height:1.28;color:#15493f;margin-top:16px;}
.hero .muted {font-size:17px;max-width:390px;}
.hero .btn {min-height:50px;font-size:18px;padding-inline:30px;}
.paths {display:grid;gap:16px;grid-template-columns:repeat(3,minmax(0,1fr));}
.paths article {display:flex;align-items:center;gap:14px;padding:19px;background:#fff;border-radius:19px;border:1px solid var(--line);box-shadow:var(--shadow);}
.paths img {width:62px;height:62px;object-fit:contain;border-radius:17px;background:#fff2d8;padding:6px;}
.paths article:nth-child(2) img {background:#e6f2fc;}
.paths article:last-child img {background:#e6faf3;padding:0;object-fit:cover;object-position:right;}
.paths p,.paths h3 {margin:4px 0;}
.room-stage header {
  display:flex;flex-wrap:wrap;align-items:center;padding:6px 16px;
  background:linear-gradient(105deg,#fffdf6,#f4fbf4 58%,#e9f7f1);
  color:#194837;border-bottom:1px solid #c9e1d5;gap:8px 16px;
}
.room-stage header strong {font-size:17px;letter-spacing:.04em;}
.room-stage .pill {
  display:inline-flex;align-items:center;justify-content:center;min-height:42px;padding:0 16px;
  color:#1d5b49;background:#fffefa;border:1px solid #cde1d5;border-radius:24px;
  box-shadow:0 2px 4px #173f2a0a;font-size:15px;font-weight:700;
}
.room-stage header .pill:focus-visible {outline:3px solid #dca24e;outline-offset:1px;}
.task-entry {display:inline-flex;align-items:center;justify-content:center;text-decoration:none;min-height:42px;}
.room-stage .task-entry {
  margin-left:auto;color:#fff;gap:8px;background:linear-gradient(#10826b,#086b57);
  border-color:#086b57;box-shadow:inset 0 1px #ffffff30,0 3px 8px #086b5721;
}
.room-stage .task-entry::before {
  content:"";width:13px;height:15px;box-sizing:border-box;border:1.6px solid currentColor;border-radius:3px;
  background:linear-gradient(currentColor,currentColor) center 30% / 60% 1.5px no-repeat,
             linear-gradient(currentColor,currentColor) center 70% / 60% 1.5px no-repeat;
}
@media (hover:hover) {
  .room-stage header button.pill:hover {background:#e6f5ec;border-color:#84b99f;}
  .room-stage .task-entry:hover {background:#065e4b;}
}
@media (max-width:540px) {
  .room-stage header {padding:4px 8px;gap:6px;}
  .room-stage .pill {font-size:13px;padding-inline:10px;}
  .room-stage header strong {font-size:14px;letter-spacing:0;}
}
@media (max-width:384px) {
  .room-stage header strong {display:none;}
}
@media(max-width:1040px){.paths{grid-template-columns:1fr;gap:9px;}.paths article{padding:12px 16px;}.paths img{width:46px;height:46px;}}
@media(max-width:700px){.hero{grid-template-columns:1fr;text-align:center;padding:18px;}.hero img{grid-row:1;max-width:225px;}.actions{justify-content:center;}.hero .muted{font-size:15px;margin:8px auto;}}
</style>
