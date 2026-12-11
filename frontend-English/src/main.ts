import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import './style.css'
import { syncPendingPractice } from './utils/practice-submission'
import { syncRoomEvidence } from './utils/room-lesson'
import { startLearningShell } from './utils/learning-shell'

startLearningShell()
window.addEventListener('online', syncRoomEvidence)
void syncRoomEvidence()
window.addEventListener('online', syncPendingPractice)

createApp(App).use(createPinia()).use(router).mount('#app')
