<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { activityLabel, roomActivity, roomTaskCompleted, type RoomActivity } from '../utils/room-lesson'
import { readPracticeRecap } from '../utils/practice-storage'
import { checkedFirstEvidence, reviewPreviewText, type PracticeRecap } from '../utils/practice-recap'
import { useSessionStore } from '../stores/session'
import { useRoute, useRouter } from 'vue-router'

const route = useRoute()
const router = useRouter()
const session = useSessionStore()
const resultHeading = ref<HTMLHeadingElement | null>(null)
const recap = ref<PracticeRecap | null>(null)
const activity = computed(() => roomActivity(recap.value?.roomActivity) ?? roomActivity(route.query.activity))
const completedActivity = ref<RoomActivity>()
function refreshReceipt() {
  const id = route.query.receipt
  recap.value = typeof id === 'string' ? readPracticeRecap(id) : null
  completedActivity.value = activity.value && roomTaskCompleted(activity.value) ? activity.value : undefined
}
watch(() => [route.query.receipt, route.query.activity, session.token, session.profileVersion], refreshReceipt, { immediate:true })
onMounted(() => {
  window.addEventListener('storage', refreshReceipt)
  const state = window.history.state
  if (state?.focusStudyResult !== true) return
  window.history.replaceState({ ...state, focusStudyResult: false }, '')
  resultHeading.value?.focus()
})
onUnmounted(() => window.removeEventListener('storage', refreshReceipt))
const result = computed(() => recap.value?.result)
const correct = computed(() => result.value?.correct ?? Number(route.query.correct))
const total = computed(() => result.value?.total ?? Number(route.query.total))
const valid = computed(() => (!('receipt' in route.query) || !!recap.value) && Number.isInteger(correct.value) && Number.isInteger(total.value) && total.value > 0 && correct.value >= 0 && correct.value <= total.value)
const isAssessment = computed(() => result.value?.assessment ?? (route.query.assessment === '1'))
const assessmentDays = computed(() => result.value?.assessmentDays ?? (route.query.days === '30' ? 30 : 7))
const isReview = computed(() => (result.value?.mode ?? route.query.mode) === 'review')
const nextReview = computed(() => reviewPreviewText(result.value?.nextReview))
const first = computed(() => checkedFirstEvidence(recap.value,correct.value))
const accuracy = computed(() =>
  total.value === 0 ? 0 : Math.round((correct.value / total.value) * 100),
)
const message = computed(() => {
  if (isAssessment.value) return '这次小测的结果已记到家长周报。'
  if (isReview.value) {
    return accuracy.value >= 80
      ? '这组复习完成啦，系统会给需要巩固的词安排下次练习。'
      : '还有没记住的，过一会儿再复习一次。'
  }
  return accuracy.value >= 80
    ? '这一关很稳，家长会看到进步。'
    : '错词已记入错词本，稍后再练一次。'
})
</script>

<template>
  <section class="result-page">
    <div v-if="!valid" class="card result">
      <h1 ref="resultHeading" tabindex="-1">还没有练习结果</h1><p class="muted">完成一组练习后，就可以在这里查看表现。</p>
      <router-link to="/home" class="btn">回到今日冒险</router-link>
    </div>
    <div v-else class="card result">
      <div class="kicker">{{ isAssessment ? assessmentDays + ' 天记忆小测完成' : isReview ? '复习完成' : '本关完成' }}</div>
      <div class="score">{{ accuracy }}%</div>
      <h1 ref="resultHeading" tabindex="-1">答对 {{ correct }} / {{ total }}</h1>
      <p v-if="recap && route.query.alreadyCompleted === '1'" class="muted" role="status">这组练习已提交，以下是先前保存的结果。</p>
      <p v-if="!isAssessment" class="muted">这是本组首答成绩。</p>
      <p class="muted">{{ message }}</p>
      <p v-if="first">首答独立答对 {{ first.independent }} 词<span v-if="first.choice"> · 选择辨认 {{ first.choice }} 词</span><span v-if="first.hinted"> · 借提示答对 {{ first.hinted }} 词</span><span v-if="first.reading"> · 看词补答对 {{ first.reading }} 词</span></p>
      <p v-if="recap?.evidenceVersion === 2 && recap.corrected.length" class="muted">再试时自己改对 {{ recap.corrected.length }} 词 · {{ recap.corrected.slice(0, 3).join('、') }}</p>
      <p v-if="recap?.correctionCounts?.choice" class="muted">再试时从选项里认对 {{ recap.correctionCounts.choice }} 词</p>
      <p v-if="recap?.correctionCounts?.hint" class="muted">再试时借提示改对 {{ recap.correctionCounts.hint }} 词</p>
      <p v-if="recap?.correctionCounts?.reading" class="muted">再试时看词补答对 {{ recap.correctionCounts.reading }} 词</p>
      <p v-if="!isAssessment">新学 {{ result?.learned ?? Number(route.query.learned || 0) }} 词 · 复习 {{ result?.reviewed ?? Number(route.query.reviewed || 0) }} 词</p>
      <p v-if="result?.uncreditedAnswers ?? Number(route.query.uncredited || 0)" class="muted">其中 {{ result?.uncreditedAnswers ?? Number(route.query.uncredited) }} 题已保存为巩固练习。</p>
      <p v-if="!isAssessment">待巩固 {{ result?.retryWords ?? Number(route.query.retryWords || 0) }} 词 · +{{ result?.earnedPoints ?? Number(route.query.earned || 0) }} 积分</p>
      <p v-if="isAssessment && (result?.independentCorrect ?? route.query.independent) != null" class="muted">首答独立答对 {{ result?.independentCorrect ?? Number(route.query.independent) }} 词</p>
      <p v-if="isAssessment && (result?.outsideWindow ?? Number(route.query.outside || 0))" class="muted">其中 {{ result?.outsideWindow ?? Number(route.query.outside) }} 词在测验窗口结束后答完，周报单独记录。</p>
      <p v-if="nextReview" class="muted">{{ nextReview }}。</p>
      <p v-if="completedActivity" class="muted">小屋任务已完成。</p>
      <router-link to="/home" class="btn">完成，回到首页</router-link>
      <div class="actions">
        <router-link v-if="activity" class="btn line" :to="{ path: '/partner', query: { activity, returnReceipt: recap?.sessionId } }">{{ completedActivity ? '回看小屋任务' : activityLabel(activity) }}</router-link>
        <router-link v-else class="btn line" to="/partner">去伙伴小屋</router-link>
        <button
          class="btn line"
          @click="router.push(isReview ? '/wrong' : '/study')"
        >
          {{ isReview ? '选择下一组单词' : '再闯一关' }}
        </button>
        <router-link v-if="recap?.wrongs.length" :to="{path:'/study',query:{mode:'review',retestReceipt:recap.sessionId}}" class="btn line">重测这些错词</router-link>
      </div>
    </div>
  </section>
</template>

<style scoped>
.result-page {
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 24px;
  background:
    radial-gradient(900px 320px at 15% 0%, #fff6df 0%, transparent 55%),
    linear-gradient(180deg, #fbfaf7 0%, #eef6ef 100%);
}

.result {
  width: min(480px, 100%);
  text-align: center;
  padding: 48px 28px;
  margin: 0;
}

.result h1:focus-visible { outline: 3px solid var(--brand-dark); outline-offset: 4px; }

.score {
  font-size: 72px;
  font-weight: 800;
  color: var(--brand);
  line-height: 1;
  margin: 8px 0;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 12px;
  margin-top: 8px;
}
</style>
