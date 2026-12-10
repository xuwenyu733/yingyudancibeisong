<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from 'vue'
import { useSessionStore } from '../stores/session'

const session = useSessionStore()
const loading = ref(false)
const errorText = ref('')
const roomUrl = ref('')
const frame = ref<HTMLIFrameElement>()
const enter = ref<HTMLButtonElement>()
const closeButton = ref<HTMLButtonElement>()
let pending: AbortController | undefined
let roomOrigin = ''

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
    const response = await fetch(new URL('/api/v1/room-access/ticket', base), {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.token },
      body: '{}', signal: pending.signal,
    })
    const data = await response.json()
    if (!response.ok || typeof data.ticket !== 'string' || !/^[a-f0-9]{64}$/.test(data.ticket)) {
      throw new Error(data.message || '暂时无法进入小屋，请稍后重试')
    }
    base.searchParams.set('host', '1')
    base.searchParams.set('roomApi', base.origin)
    base.hash = 'roomTicket=' + data.ticket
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
  await nextTick()
  enter.value?.focus()
}
function receive(event: MessageEvent) {
  if (event.origin === roomOrigin && event.source === frame.value?.contentWindow &&
      event.data?.protocolVersion === 1 && event.data?.type === 'event' && event.data?.event === 'room-access-exit') {
    void closeRoom()
  }
}
onMounted(() => window.addEventListener('message', receive))
onUnmounted(() => { pending?.abort(); window.removeEventListener('message', receive) })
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
          <button ref="enter" class="btn" type="button" :disabled="loading" @click="openRoom">{{ loading ? '正在连接小屋…' : '进入我的小屋' }}</button>
        </div>
        <p v-if="errorText" role="alert" class="muted">{{ errorText }}</p>
      </div>
      <img src="/illustrations/home-primary.webp" alt="" />
    </div>
  </section>
  <section v-else class="room-stage" aria-label="我的伙伴小屋">
    <header><button ref="closeButton" class="pill" @click="closeRoom">‹ 返回伙伴页</button><strong>我的伙伴小屋</strong></header>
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
