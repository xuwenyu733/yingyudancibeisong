import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import './style.css'
import { installDragScroll } from '../../pet-house/source-connected/drag-scroll.mjs'
import { syncPendingPractice } from './utils/practice-submission'
import { syncRoomEvidence } from './utils/room-lesson'
import { startLearningShell } from './utils/learning-shell'
import { discardLegacyIdentity } from './utils/child-privacy'

discardLegacyIdentity()
startLearningShell()
const stopPageDrag = installDragScroll(document, { mobileOnly: true })
if (import.meta.hot) import.meta.hot.dispose(stopPageDrag)
// The application owns reconnects even when a child has left the room.
function syncOnReconnect() {
  void syncPendingPractice('reconnect')
  void syncRoomEvidence('reconnect')
}
window.addEventListener('online', syncOnReconnect)
if (import.meta.hot) import.meta.hot.dispose(() => window.removeEventListener('online', syncOnReconnect))
void syncRoomEvidence()

createApp(App).use(createPinia()).use(router).mount('#app')
