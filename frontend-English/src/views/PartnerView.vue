<script setup lang="ts">
import { activityLabel, recordRoomEvidence, roomActivity, roomTaskCompleted, syncRoomEvidence, type RoomActivity } from '../utils/room-lesson'
import { capturePracticeProfile, practiceProfileIsCurrent, readPracticeRecap, type PracticeProfile } from '../utils/practice-storage'
import { validPracticeReceipt } from '../utils/practice-recap'
import { useRoute, useRouter } from 'vue-router'
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
const route = useRoute()
const router = useRouter()
const sharedDesign = computed(() => typeof route.query.design === 'string' &&
  /^(?:\d{4}|s[0-9a-f]{24})$/.test(route.query.design) ? route.query.design : '')
const loading = ref(false)
const errorText = ref('')
const roomUrl = ref('')
const frame = ref<HTMLIFrameElement>()
const enter = ref<HTMLButtonElement>()
const closeButton = ref<HTMLButtonElement>()
let pending: AbortController | undefined
let roomOrigin = ''
let boundChild = ''
let boundActivity: RoomActivity | undefined
let boundProfile: PracticeProfile | undefined
const requestedActivity = computed(() => roomActivity(route.query.activity))
const returnReceipt = computed(() => !sharedDesign.value && requestedActivity.value &&
  validPracticeReceipt(route.query.returnReceipt) ? route.query.returnReceipt : undefined)
const enterLabel = computed(() => {
  if (loading.value) return '正在连接小屋…'
  if (sharedDesign.value) return '在我的小屋查看好友装修'
  if (!requestedActivity.value) return '进入我的小屋'
  return roomTaskCompleted(requestedActivity.value) ? '回看小屋任务' : activityLabel(requestedActivity.value)
})
const reportStatus = ref('')

async function openRoom() {
  if (loading.value) return
  loading.value = true
  errorText.value = ''
  pending = new AbortController()
  const timeout = window.setTimeout(() => pending?.abort(), 12000)
  try {
    const base = new URL(import.meta.env.VITE_ROOM_URL || location.origin)
    if (!import.meta.env.VITE_ROOM_URL) { base.port = '8899'; base.pathname = '/' }
    if (!/^https?:$/.test(base.protocol) || base.username || base.password) throw new Error('小屋地址设置有误')
    roomOrigin = base.origin
    const profile = capturePracticeProfile()
    const { token } = profile.session
    if (!token) throw new Error('请先登录学习账号，再进入仓鼠屋')
    const selected = profile.childId
    const activity = requestedActivity.value
    const response = await fetch(new URL('/api/v1/room-access/ticket', base), {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ childId: selected || undefined }), signal: pending.signal,
    })
    const data = await response.json().catch(() => null)
    if (!practiceProfileIsCurrent(profile)) throw new Error('档案刚发生切换，请重新打开小屋。')
    if (response.status !== 200 || typeof data?.ticket !== 'string' || !/^[a-f0-9]{64}$/.test(data.ticket) ||
        typeof data.childId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(data.childId)) {
      const message = typeof data?.message === 'string' && data.message.trim()
      throw new Error(message ? data.message.trim().slice(0, 240) : '暂时无法进入小屋，请稍后重试')
    }
    base.searchParams.set('host', '1')
    base.searchParams.set('roomApi', base.origin)
    if (sharedDesign.value) base.searchParams.set('design', sharedDesign.value)
    else if (activity) base.searchParams.set('activity', activity)
    if (selected && selected !== data.childId) throw new Error('档案刚发生切换，请重新打开小屋。')
    boundChild = data.childId
    boundActivity = sharedDesign.value ? undefined : activity
    boundProfile = profile
    base.hash = new URLSearchParams({ roomTicket: data.ticket, roomChild: boundChild }).toString()
    roomUrl.value = base.href
    await nextTick()
    closeButton.value?.focus()
  } catch (error) {
    errorText.value = error instanceof Error && error.name !== 'AbortError' && !(error instanceof TypeError)
      ? error.message : '暂时连不上小屋。请检查网络，再点一次进入。'
  } finally { window.clearTimeout(timeout); loading.value = false }
}

async function closeRoom() {
  roomUrl.value = ''
  boundChild = ''; boundActivity = undefined; boundProfile = undefined; reportStatus.value = ''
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
  if (event.data.event === 'room-lesson-completed') {
    reportStatus.value = recordRoomEvidence(event.data.detail, boundChild, boundActivity)
      ? '任务记录已保存，联网后会同步到家长周报。' : '任务记录暂时无法保存。'
  }
}
onMounted(() => {
  window.addEventListener('message', receive)
  window.addEventListener('online', syncRoomEvidence)
  void syncRoomEvidence()
})
onUnmounted(() => {
  pending?.abort()
  window.removeEventListener('message', receive)
  window.removeEventListener('online', syncRoomEvidence)
})
</script>

<template>
  <section v-if="!roomUrl" class="page">
    <header class="head"><h1>我的伙伴</h1></header>
    <div class="card hero">
      <div>
        <div class="tag green">伙伴小屋</div>
        <h2>回家看看你的伙伴</h2>
        <p class="muted">用学习积分添置家具，布置房间，也可以邀请好友来做客。</p>
        <div class="actions">
          <button ref="enter" class="btn" type="button" :disabled="loading" @click="openRoom">{{ enterLabel }}</button>
        </div>
        <p v-if="errorText" role="alert" class="muted">{{ errorText }}</p>
      </div>
      <img src="/illustrations/home-primary.webp" alt="" />
    </div>
  </section>
  <section v-else class="room-stage" aria-label="我的伙伴小屋">
    <header><button ref="closeButton" class="pill" @click="closeRoom">{{ returnReceipt ? '‹ 返回练习结果' : '‹ 返回伙伴页' }}</button><strong>我的伙伴小屋</strong><span v-if="reportStatus" role="status" class="muted">{{ reportStatus }}</span></header>
    <iframe ref="frame" :src="roomUrl" title="我的仓鼠屋" allow="autoplay; fullscreen" allowfullscreen />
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
.room-stage header { display:flex;align-items:center;gap:12px;padding:6px 12px;background:#fffdfa; }
.room-stage iframe { width:100%; height:100%; border:0; }
</style>
