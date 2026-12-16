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
    if (route==='pages/room/index') {
      // Only same-origin packaged/paired rooms are allowed to handle Back.
      // Use their own close controls so confirmation and pending saves still run.
      const frame=document.querySelector<HTMLIFrameElement>('.room-page iframe');
      try {
        const doc=frame?.contentDocument;
        if (doc) {
          const actions=doc.querySelectorAll<HTMLButtonElement>([
            '.social-visit [aria-label="切换参观楼层"][aria-expanded="true"]',
            '.social-visit [aria-label="返回我的小屋"]',
            '.studio-trial .studio-cancel',
            '.room-profile-close','.room-shop__close','.life-close','.estate-close',
            '.companion-close','.companion-tour-close','[aria-label="关闭装修码"]',
            '[data-room-action="more"][aria-expanded="true"]',
            '[role="dialog"] header button',
          ].join(','));
          const visible=Array.from(actions).filter(button=>{
            if (button.closest('[hidden],[inert]') || !button.getClientRects().length) return false;
            if (!button.matches('.studio-trial .studio-cancel,[aria-label^="关闭"],[aria-label="返回我的小屋"],[aria-label="切换参观楼层"],[data-room-action="more"]') &&
                button.textContent?.trim()!=='关闭') return false;
            const box=button.getBoundingClientRect();
            return button.contains(doc.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
          });
          const close=visible.find(button=>button.getAttribute('aria-label')==='切换参观楼层') ?? visible.at(-1);
          if (close) { if (!close.disabled) close.click(); return true; }
        }
      } catch { /* An external frame is controlled only by its own host. */ }
      return click('.room-page .page-back');
    }
    // Use the practice page's own guard and preserve the task it came from.
    if (route==='pages/study/play') {
      click('.study .exit');
      return true;
    }
    if (!route || ['pages/home/index','pages/auth/login'].includes(route)) return false;
    if (route==='pages/parent/index'||route==='pages/pet/index') { uni.switchTab({url:'/pages/home/index'});return true; }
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
