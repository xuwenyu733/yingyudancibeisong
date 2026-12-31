<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { request } from '../api/http'
import { useRoute, useRouter } from 'vue-router'
import { useSessionStore } from '../stores/session'
import { roleLabels, staffPage } from '../staff-scope'

const session = useSessionStore()
const router = useRouter()
const route = useRoute()
const menuOpen = ref(false)
watch(
  () => route.path,
  () => {
    menuOpen.value = false
  },
)

const roleLabel = computed(() => session.user ? roleLabels[session.user.role] : '未登录')

const menus = computed(() => {
  const base = [
    { to: '/dashboard', label: '数据看板', ico: '▣' },
    { to: '/catalog', label: '词库管理', ico: '▤' },
    { to: '/users', label: '家长 / 孩子', ico: '◎' },
    { to: '/orders', label: '历史订单', ico: '◇' },
    { to: '/tasks', label: '每日任务', ico: '✓' },
    { to: '/shop', label: '积分商城', ico: '✦' },
  ]
  if (session.isSuper) {
    base.push({ to: '/audits', label: '操作审计', ico: '☰' }, { to: '/admins', label: '系统设置', ico: '⚙' })
  }
  return base.filter(item => staffPage(session.user?.role, item.to))
})

const revoking = ref(false)
async function revoke() {
  if (revoking.value || !session.approveLogout() || !confirm('确定退出当前管理账号的所有设备？')) return
  revoking.value = true
  try {
    await request('/admin/auth/end-sessions', { method: 'POST' })
    finishLogout()
  } catch {
    session.flash('没有收到服务器确认，请重新核对登录状态。')
  } finally { revoking.value = false }
}
function finishLogout() {
  session.logout()
  void router.replace('/login')
}
function logout() {
  if (!revoking.value && session.approveLogout()) finishLogout()
}
</script>

<template>
  <div class="shell">
    <aside class="side">
      <div class="brand">
        <span class="mark">词</span>
        <div class="brand-copy">
          <strong>单词闯关</strong>
          <span>管理后台</span>
        </div>
      </div>
      <button
        class="menu-toggle"
        type="button"
        :aria-expanded="menuOpen"
        aria-controls="admin-navigation"
        @click="menuOpen = !menuOpen"
      >
        {{ menuOpen ? '收起菜单' : '页面菜单' }}
      </button>
      <nav id="admin-navigation" class="nav" :class="{ 'is-open': menuOpen }" aria-label="后台导航">
        <router-link v-for="item in menus" :key="item.to" :to="item.to" @click="menuOpen = false">
          <span class="nav-ico" aria-hidden="true">{{ item.ico }}</span>
          <span>{{ item.label }}</span>
        </router-link>
      </nav>
      <div class="side-foot">当前角色 · {{ roleLabel }}</div>
    </aside>

    <div class="workspace">
      <header class="topbar">
        <span class="topbar-user">
          {{ roleLabel }} · <b>{{ session.user?.username }}</b>
        </span>
        <button class="link-btn" type="button" :disabled="revoking" @click="logout">退出</button
        ><button class="link-btn" type="button" :disabled="revoking" @click="revoke">退出全部设备</button>
        <button v-if="session.isSuper" class="chip-btn" type="button" @click="router.push('/admins')">
          管理员账号
        </button>
      </header>

      <div v-if="session.notice" class="toast" role="status">
        {{ session.notice }}
        <button class="link-btn" type="button" @click="session.clearNotice()">关闭</button>
      </div>

      <main class="main">
        <router-view />
      </main>
    </div>
  </div>
</template>
