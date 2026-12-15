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
if (import.meta.env.VITE_PAIRED_LAN === '1') {
  Object.assign(window,{wordQuestGoBack:() => {
    const pages = getCurrentPages();
    const route = pages[pages.length - 1]?.route || '';
    const click = (selector:string) => {
      const button = Array.from(document.querySelectorAll<HTMLElement>(selector)).find(n => n.getClientRects().length);
      button?.click();
      return !!button;
    };
    if (click('uni-modal .uni-modal__btn_default')) return true;
    if (route==='pages/room/index' && click('.room-page .page-back')) return true;
    if (route==='pages/study/play' && click('[aria-label="返回学习页"],[aria-label="返回"],.study-back,.page-back')) return true;
    if (!route || ['pages/home/index','pages/auth/login'].includes(route)) return false;
    if (pages.length>1) { uni.navigateBack(); return true; }
    if (route==='pages/child/create') return false;
    uni.switchTab({url:'/pages/home/index'});
    return true;
  }});
}
// #endif

function syncOnReconnect() {
  void syncPendingPractice('reconnect');
  void syncRoomEvidence('reconnect');
}

// The web connection API also changes on disconnect and bandwidth shifts.
// Only the browser's online event represents a web reconnect.
// #ifdef H5
window.addEventListener('online', syncOnReconnect);
// #endif

export function createApp() {
  const app = createSSRApp(App);
  app.use(createPinia());
  // #ifndef H5
  uni.onNetworkStatusChange?.(event => { if (event.isConnected) syncOnReconnect(); });
  // #endif
  return {
    app,
  };
}
