import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import * as api from '../api'
import type { AdminUser } from '../types'

import { storedToken, saveLogin, endLogin } from '../api/identity'

export const useSessionStore = defineStore('session', () => {
  const token = ref(storedToken())
  const user = ref<AdminUser | null>(null)
  const notice = ref('')

  const isSuper = computed(() => user.value?.role === 'SUPER_ADMIN')
  const isLoggedIn = computed(() => Boolean(token.value))

  async function login(username: string, password: string) {
    const res = await api.login(username, password)
    saveLogin(res.token)
    token.value = res.token
    user.value = res.user
  }

  function logout() {
    endLogin(token.value)
    token.value = ''
    user.value = null
  }

  async function refreshMe() {
    if (!token.value) return
    const me = await api.fetchMe()
    user.value = me
  }

  function flash(message: string) {
    notice.value = message
    window.setTimeout(() => {
      if (notice.value === message) notice.value = ''
    }, 3200)
  }

  function clearNotice() {
    notice.value = ''
  }

  return {
    token,
    user,
    notice,
    isSuper,
    isLoggedIn,
    login,
    logout,
    refreshMe,
    flash,
    clearNotice,
  }
})
