import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import * as api from '../api'
import type { AdminUser } from '../types'

import { storedToken, saveLogin, endLogin } from '../api/identity'

function activeOperator(value: AdminUser | null | undefined): value is AdminUser {
  return !!value && value.enabled === true &&
    typeof value.id === 'string' && !!value.id.trim() &&
    typeof value.username === 'string' && !!value.username.trim() &&
    ['ADMIN', 'SUPER_ADMIN', 'EDITOR', 'SUPPORT'].includes(value.role)
}

export const useSessionStore = defineStore('session', () => {
  const token = ref(storedToken())
  const user = ref<AdminUser | null>(null)
  const notice = ref('')
  // Transfer a review selection within this operator's in-memory session.
  // Browser history only carries a marker, never the family identifier.
  let reviewFamily: { id: string } | undefined
  function selectReviewFamily(id: string) {
    const selection = { id }
    reviewFamily = isSuper.value ? selection : undefined
    return () => {
      if (reviewFamily !== selection) return false
      reviewFamily = undefined
      return true
    }
  }
  function takeReviewFamily() {
    const id = reviewFamily?.id ?? ''
    reviewFamily = undefined
    return isSuper.value ? id : ''
  }

  const isSuper = computed(() => user.value?.role === 'SUPER_ADMIN')
  const isLoggedIn = computed(() => Boolean(token.value))
  let guard: (() => boolean) | undefined
  function guardLogout(callback: () => boolean) {
    guard = callback
    return () => { if (guard === callback) guard = undefined }
  }
  function approveLogout() {
    return !guard || guard()
  }

  async function login(username: string, password: string, temporary = true) {
    const res = await api.login(username, password)
    if (!activeOperator(res?.user) || typeof res?.token !== 'string') {
      throw new Error('未能确认管理账号和岗位，请重新登录。')
    }
    saveLogin(res.token, temporary)
    reviewFamily = undefined
    notice.value = ''
    token.value = res.token
    user.value = res.user
  }

  function logout() {
    let cleared = false
    try {
      cleared = endLogin(token.value)
    } finally {
      reviewFamily = undefined
      notice.value = ''
      token.value = ''
      user.value = null
      if (!cleared) {
        document.documentElement.style.visibility = 'hidden'
        window.location.replace('/login?clear=failed')
      }
    }
  }

  async function refreshMe() {
    if (!token.value) return
    const expected = token.value
    const me = await api.fetchMe()
    if (expected !== token.value) return
    if (!activeOperator(me) || (user.value && user.value.id !== me.id)) {
      logout()
      throw new Error('未能确认管理账号和岗位，请重新登录。')
    }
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
    guardLogout,
    approveLogout,
    login,
    logout,
    refreshMe,
    flash,
    clearNotice,
    selectReviewFamily,
    takeReviewFamily,
  }
})
