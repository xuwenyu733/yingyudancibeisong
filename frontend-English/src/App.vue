<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { fetchChildren } from './api'
import { useSessionStore } from './stores/session'
import { resolveAvatar } from './utils/avatar'
import { gradeLabel } from './utils/format'
import { capturePracticeProfile, practiceProfileIsCurrent } from './utils/practice-storage'

const route = useRoute()
const session = useSessionStore()
const bare = computed(() => route.meta.bare === true)
const childName = ref('未建档')
const childGrade = ref('')
const avatar = ref(resolveAvatar())

const links = [
  { to: '/home', label: '今日冒险', icon: 'home' },
  { to: '/partner', label: '我的伙伴', icon: 'pet' },
  { to: '/parent', label: '家长中心', icon: 'parent' },
] as const

let generation = 0
let shownProfile = capturePracticeProfile()
const offline = () => navigator.onLine === false

function clearChildBadge(name: string) {
  childName.value = name
  childGrade.value = ''
  avatar.value = resolveAvatar()
}

async function loadChild() {
  const generationAtStart = ++generation
  const requested = capturePracticeProfile()
  if (!requested.session.token) {
    shownProfile = requested
    clearChildBadge('未建档')
    return
  }
  const unchanged = practiceProfileIsCurrent(shownProfile)
  if (offline()) {
    if (!unchanged) clearChildBadge('联网后读取档案')
    return
  }
  if (!unchanged) clearChildBadge('正在读取档案')
  try {
    const result = await fetchChildren()
    if (generationAtStart !== generation) return
    const profile = capturePracticeProfile()
    if ((result.currentChildId ?? '') !== profile.childId) return
    shownProfile = profile
    const current = result.items.find((item) => item.id === profile.childId)
    if (current) {
      childName.value = current.nickname
      childGrade.value = gradeLabel(current.grade)
      avatar.value = resolveAvatar(current.nickname, current.id)
    } else {
      childName.value = '未建档'
      childGrade.value = '先创建学习档案'
      avatar.value = resolveAvatar()
    }
  } catch {
    if (generationAtStart !== generation || !practiceProfileIsCurrent(requested)) return
    if (unchanged && offline()) return
    shownProfile = requested
    clearChildBadge('档案暂不可用')
  }
}

function refreshChangedBadge() {
  if (!practiceProfileIsCurrent(shownProfile)) void loadChild()
}

function onProfileStorage(event: StorageEvent) {
  if (event.key === null || event.key === 'wq_token' || event.key.startsWith('wq-practice-child:')) {
    refreshChangedBadge()
  }
}

onMounted(() => {
  window.addEventListener('online', loadChild)
  window.addEventListener('storage', onProfileStorage)
  window.addEventListener('focus', refreshChangedBadge)
  document.addEventListener('visibilitychange', refreshChangedBadge)
})
onUnmounted(() => {
  generation++
  window.removeEventListener('online', loadChild)
  window.removeEventListener('storage', onProfileStorage)
  window.removeEventListener('focus', refreshChangedBadge)
  document.removeEventListener('visibilitychange', refreshChangedBadge)
})

watch(
  () => [route.fullPath, session.token, session.profileVersion],
  () => {
    void loadChild()
  },
  { immediate: true },
)
</script>

<template>
  <router-view v-if="bare" />
  <div v-else class="shell">
    <aside class="side">
      <div class="brand">
        <img class="brand-mark" src="/illustrations/fox.png" alt="" />
        <div class="brand-text">
          <span class="brand-title">单词闯关</span>
          <span class="brand-sub">小学 · 初中</span>
        </div>
      </div>
      <nav class="nav" aria-label="学习导航">
        <router-link v-for="link in links" :key="link.to" :to="link.to">
          <span class="nav-icon" :data-icon="link.icon" aria-hidden="true" />
          <span>{{ link.label }}</span>
        </router-link>
      </nav>
      <div class="side-foot">
        <img class="side-avatar" :src="avatar" alt="" />
        <div>
          <strong>{{ childName }}</strong>
          <span>{{ childGrade }}</span>
        </div>
      </div>
    </aside>
    <main class="main">
      <router-view />
    </main>
  </div>
</template>
