import { defineStore } from "pinia";
import { ref } from "vue";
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
    setLearningToken("");
    token.value = "";
    uni.reLaunch({ url: "/pages/auth/login" });
  }

  return { token, hydrate, setToken, logout };
});
