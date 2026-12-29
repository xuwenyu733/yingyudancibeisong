<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSessionStore } from '../stores/session'

const session = useSessionStore()
const router = useRouter()
const username = ref('')
const password = ref('')
function hidePassword() {
  password.value = ''
}
function onVisibility() {
  if (document.hidden) hidePassword()
}
onMounted(() => {
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', hidePassword)
})
onUnmounted(() => {
  document.removeEventListener('visibilitychange', onVisibility)
  window.removeEventListener('pagehide', hidePassword)
})
const route = useRoute()
const temporary = ref(true)
const error = ref(
  route.query.clear
    ? '浏览器未确认清理，请关闭全部标签并检查站点数据。'
    : route.query.expired
      ? '长时间未操作，请重新登录。'
      : '',
)
const loading = ref(false)

async function submit() {
  if (loading.value) return
  error.value = ''
  loading.value = true
  try {
    await session.login(username.value.trim(), password.value, temporary.value)
    const next = String(route.query.next || '')
    await router.replace(
      ['/dashboard', '/catalog', '/shop', '/tasks', '/users', '/orders', '/admins', '/audits'].includes(next)
        ? next
        : '/dashboard',
    )
  } catch (e) {
    error.value = e instanceof Error ? e.message : '登录失败'
  } finally {
    password.value = ''
    loading.value = false
  }
}
</script>

<template>
  <div class="login-page">
    <div class="login-card">
      <div class="brand" style="margin-bottom: 18px; padding: 0">
        <span class="mark">词</span>
        <div class="brand-copy">
          <strong style="color: #0f172a">单词闯关</strong>
          <span>管理后台</span>
        </div>
      </div>
      <h1>登录</h1>
      <p role="status" v-if="route.query.changed === '1'">密码已更新，请使用新密码登录。</p>
      <p>使用管理账号查看词库、订单和学习数据</p>
      <form @submit.prevent="submit">
        <label>
          用户名
          <input
            :disabled="loading"
            v-model="username"
            autocomplete="username"
            placeholder="请输入用户名"
            required
          />
        </label>
        <label>
          密码
          <input
            :disabled="loading"
            v-model="password"
            type="password"
            autocomplete="current-password"
            placeholder="请输入密码"
            required
          />
        </label>
        <label
          ><input type="checkbox" style="width: auto" v-model="temporary" :disabled="loading" />仅本标签登录 ·
          共用设备建议开启</label
        >
        <p v-if="error" class="err" role="alert">{{ error }}</p>
        <button class="btn" type="submit" :disabled="loading" style="width: 100%">
          {{ loading ? '登录中…' : '进入后台' }}
        </button>
      </form>
    </div>
  </div>
</template>
