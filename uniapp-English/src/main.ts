import { createSSRApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import { syncPendingPractice } from "./utils/practice-submission";
import { syncRoomEvidence } from "./utils/room-lesson";
// #ifdef H5
import { startLearningShell } from "./utils/learning-shell";
startLearningShell();
// #endif

export function createApp() {
  const app = createSSRApp(App);
  app.use(createPinia());
  uni.onNetworkStatusChange?.(event => { if (event.isConnected) { void syncPendingPractice(); void syncRoomEvidence(); } });
  return {
    app,
  };
}
