import { defineStore } from 'pinia'
import { ref } from 'vue'
import { request } from '../api/http';
import { familyDeviceSession } from '../utils/practice-storage';
import { captureLearningSession, setLearningToken } from '../utils/learning-session'

export const useSessionStore = defineStore('session', () => {
  const token = ref(captureLearningSession().token)

  const profileVersion = ref(0)
  function profileChanged() { profileVersion.value += 1 }

  function setToken(value: string) {
    setLearningToken(value)
    token.value = value
  }

  function logout() {
    // Dispatch with the old bearer before invalidating local callbacks.
    if (familyDeviceSession()) void request('/auth/logout', { method:'POST' }).catch(() => undefined);
    endLocal()
  }

  function endLocal() {
    setLearningToken('')
    token.value = ''
  }

  return { token, setToken, logout, endLocal, profileVersion, profileChanged }
})
