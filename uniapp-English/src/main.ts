import { createSSRApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import { syncPendingPractice } from "./utils/practice-submission";
import { syncRoomEvidence } from "./utils/room-lesson";
// #ifdef H5
import { startLearningShell } from "./utils/learning-shell";
import { requestSection } from './utils/home-section';
const retired = /^#\/pages\/(member|library|wrong)\/index(?:\?|$)/.exec(location.hash);
if (retired) {
  if (retired[1] !== 'member') requestSection(retired[1] === 'wrong' ? 'learned' : 'units');
  history.replaceState(history.state, '', location.pathname + location.search + '#/pages/home/index');
}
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
