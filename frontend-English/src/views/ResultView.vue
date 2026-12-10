<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'

const route = useRoute()
const router = useRouter()
const correct = computed(() => Number(route.query.correct))
const total = computed(() => Number(route.query.total))
const valid = computed(() => Number.isInteger(correct.value) && Number.isInteger(total.value) && total.value > 0 && correct.value >= 0 && correct.value <= total.value)
const isReview = computed(() => route.query.mode === 'review')
const accuracy = computed(() =>
  total.value === 0 ? 0 : Math.round((correct.value / total.value) * 100),
)
const message = computed(() => {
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
      <h1>还没有练习结果</h1><p class="muted">完成一组练习后，就可以在这里查看表现。</p>
      <router-link to="/home" class="btn">回到今日冒险</router-link>
    </div>
    <div v-else class="card result">
      <div class="kicker">{{ isReview ? '复习完成' : '本关完成' }}</div>
      <div class="score">{{ accuracy }}%</div>
      <h1>答对 {{ correct }} / {{ total }}</h1>
      <p class="muted">{{ message }}</p>
      <p>新学 {{ Number(route.query.learned || 0) }} 词 · 复习 {{ Number(route.query.reviewed || 0) }} 词</p>
      <p>待巩固 {{ Number(route.query.retryWords || 0) }} 词 · +{{ Number(route.query.earned || 0) }} 积分</p>
      <p class="muted">当前 {{ Number(route.query.balance || 0) }} 积分，可去小屋试摆和兑换家具。</p>
      <router-link class="btn" to="/partner">去伙伴小屋</router-link>
      <div class="actions">
        <button
          class="btn"
          @click="router.push(isReview ? '/wrong' : '/study')"
        >
          {{ isReview ? '选择下一组单词' : '再闯一关' }}
        </button>
        <button class="btn line" @click="router.push('/home')">
          回到首页
        </button>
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
