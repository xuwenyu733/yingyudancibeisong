import { defineStore } from 'pinia'
import { ref } from 'vue'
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
    setLearningToken('')
    token.value = ''
  }

  return { token, setToken, logout, profileVersion, profileChanged }
})
