<script setup lang="ts">
import LearningEvidence from '../components/LearningEvidence.vue';
import { computed, onMounted, ref } from 'vue'
import { fetchChildren, fetchWeekly } from '../api'
import type { WeeklyReport } from '../types/api'
import { errorMessage } from '../utils/format'
import { createWeeklyPosterDataUrl } from '../utils/poster'
import { capturePracticeProfile, requirePracticeProfile } from '../utils/practice-storage'

const report = ref<WeeklyReport | null>(null)
const errorText = ref('')
const posterUrl = ref('')
const making = ref(false)
const title = computed(() =>
  report.value?.child ? `${report.value.child.nickname}的学习周报` : '学习周报',
)
const maxCount = computed(() => Math.max(1, ...(report.value?.daily.map((item) => item.count) || [1])))

function barHeight(count: number) {
  return `${count ? Math.max(3, Math.round((count / maxCount.value) * 120)) : 0}px`
}

function makePoster() {
  if (!report.value) return
  making.value = true
  errorText.value = ''
  try {
    posterUrl.value = createWeeklyPosterDataUrl({
      title: title.value,
      report: report.value,
    })
  } catch (error) {
    errorText.value = errorMessage(error)
  } finally {
    making.value = false
  }
}

function downloadPoster() {
  if (!posterUrl.value) return
  const link = document.createElement('a')
  link.href = posterUrl.value
  link.download = `${title.value}.png`
  link.click()
}

onMounted(async () => {
  try {
    await fetchChildren()
    const profile = capturePracticeProfile()
    const result = await fetchWeekly()
    requirePracticeProfile(profile)
    report.value = result
  } catch (error) {
    errorText.value = errorMessage(error)
  }
})
</script>

<template>
  <section class="page">
    <router-link class="pill" to="/parent">‹ 返回家长中心</router-link>
    <p v-if="errorText" class="card" role="alert">{{ errorText }}</p>
    <p v-if="!report && !errorText" role="status" class="card">正在读取周报…</p>
    <div v-if="report" class="card">
      <div class="kicker">近 7 天</div>
      <h1>{{ title }}</h1>
      <div class="stats">
        <div><div class="num">{{ report?.studiedCount || 0 }}</div><div class="muted">词次</div></div>
        <div><div class="num">{{ report?.accuracy || 0 }}%</div><div class="muted">正确率</div></div>
        <div><div class="num">{{ report?.streak || 0 }}</div><div class="muted">连续天数</div></div>
      </div>
      <div class="bars" aria-label="每天的练习词次">
        <div v-for="item in report?.daily || []" :key="item.date" class="bar-col">
          <strong>{{ item.count }}</strong>
          <div class="bar" :style="{ height: barHeight(item.count) }" />
          <span>{{ item.date.slice(5) }}</span>
        </div>
      </div>
      <button class="btn" :disabled="!report || making" @click="makePoster">
        {{ making ? '生成中...' : '生成分享海报' }}
      </button>
    </div>
    <LearningEvidence :report="report" />
    <div v-if="report" class="card">
      <h2>近 7 天答错的词</h2>
      <p v-if="!report?.wrongTop.length" class="muted">{{ report.studiedCount ? '近 7 天没有答错的词。' : '近 7 天还没有练习记录。' }}</p>
      <div v-for="(word, index) in report.wrongTop" :key="index" class="row weak">
        <span>{{ word.spelling }} · {{ word.meaning }}</span>
        <span class="lock">答错 {{ word.wrongCount }} 次</span>
      </div>
      <p class="muted">以前的错词可以在复习小站继续练。</p>
    </div>
    <div v-if="posterUrl" class="card">
      <h2>海报预览</h2>
      <img class="poster" :src="posterUrl" :alt="title" />
      <button class="btn" @click="downloadPoster">下载 PNG</button>
    </div>
  </section>
</template>

<style scoped>
.bars {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  height: 160px;
  margin-top: 20px;
  margin-bottom: 18px;
}

.bar-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  color: #6b7689;
  font-size: 12px;
}

.bar {
  width: 16px;
  border-radius: 999px;
  background: var(--brand);
}

.weak {
  padding: 10px 0;
  border-top: 1px solid #eef2f7;
}

.lock {
  color: #d97706;
  font-weight: 700;
}

.poster {
  display: block;
  width: min(100%, 360px);
  margin: 12px 0 16px;
  border-radius: 16px;
  background: #eef2f7;
}
</style>
