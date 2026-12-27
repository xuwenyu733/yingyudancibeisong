import { defineStore } from "pinia";
import { ref } from "vue";
import { request } from '../api/http';
import { familyDeviceSession } from '../utils/practice-storage';
import { captureLearningSession, setLearningToken } from "../utils/learning-session";

export const useSessionStore = defineStore("session", () => {
  const token = ref("");

  function hydrate() {
    token.value = captureLearningSession().token;
  }

  function setToken(value: string) {
    setLearningToken(value);
    token.value = value;
  }

  function logout() {
    // Dispatch with the old bearer before invalidating local callbacks.
    if (familyDeviceSession()) void request('/auth/logout', { method:'POST' }).catch(() => undefined);
    endLocal()
  }

  function endLocal() {
    setLearningToken("");
    token.value = "";
    uni.reLaunch({ url: "/pages/auth/login" });
  }

  return { token, hydrate, setToken, logout, endLocal };
});
