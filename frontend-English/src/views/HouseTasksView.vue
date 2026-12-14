<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import TaskBoard from '../components/TaskBoard.vue'
import { capturePracticeProfile, practiceProfileIsCurrent } from '../utils/practice-storage'
const route = useRoute()
const router = useRouter()
const profile = capturePracticeProfile()
function back() {
  if (route.query.via === 'room' && practiceProfileIsCurrent(profile)) {
    void router.replace({path: '/partner', state: { reopenHouse: profile.childId }})
  } else void router.replace('/partner')
}
</script>
<template>
  <section class="page task-page">
    <header>
      <button type="button" class="btn line" @click="back">{{ route.query.via === 'room' ? '‹ 返回小屋' : '‹ 返回伙伴页' }}</button>
      <h1>任务列表</h1>
    </header>
    <TaskBoard full />
  </section>
</template>
<style scoped>
.task-page { max-width: 980px; margin: auto; }
.task-page header { display: flex; gap: 18px; align-items: center; }
.task-page h1 { font-size: clamp(22px,3vw,30px); margin: 0; }
</style>
