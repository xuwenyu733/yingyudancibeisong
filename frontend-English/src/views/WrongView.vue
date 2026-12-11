<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { fetchChildren, fetchReviewQueue, fetchTextbooks, fetchToday } from '../api'
import type { Word, Textbook } from '../types/api'
import { errorMessage } from '../utils/format'
import { capturePracticeProfile, requirePracticeProfile } from '../utils/practice-storage'

const router = useRouter()
const words = ref<Word[]>([])
const books = ref<Textbook[]>([])
const loading = ref(true)
const due = ref(0)
const errorText = ref('')
const selectedBookId = ref('')
const selectedUnitId = ref('')
const groups = computed(() => {
  const byUnit = new Map<string, Word[]>()
  for (const word of words.value) {
    const id = word.unitId || ''
    const rows = byUnit.get(id) || []
    rows.push(word)
    byUnit.set(id, rows)
  }
  const available = books.value.map(book => ({
    id: book.id, title: book.name,
    units: book.units.filter(unit => byUnit.has(unit.id)).map(unit => {
      const items = byUnit.get(unit.id)!
      byUnit.delete(unit.id)
      return { id: unit.id, title: unit.title, items }
    })
  })).filter(book => book.units.length)
  for (const [id, items] of byUnit) {
    available.push({ id: 'unlisted-' + id, title: '其他词书', units: [{ id: id || 'unassigned', title: '待复习单词', items }] })
  }
  return available
})
const book = computed(() => groups.value.find(item => item.id === selectedBookId.value) || groups.value[0])
const unit = computed(() => book.value?.units.find(item => item.id === selectedUnitId.value) || book.value?.units[0])
async function load() {
  loading.value = true
  errorText.value = ''
  try {
    await fetchChildren()
    const profile = capturePracticeProfile()
    const [queue, catalog, today] = await Promise.all([fetchReviewQueue(), fetchTextbooks(), fetchToday()])
    requirePracticeProfile(profile)
    due.value = today.reviewDue ?? 0
    words.value = queue
    books.value = catalog.items
  } catch (error) { errorText.value = errorMessage(error) }
  finally { loading.value = false }
}
onMounted(load)
</script>
<template>
  <section class="page page-wide">
    <header class="head">
      <div>
        <h1>复习小站 ✨</h1>
        <p class="muted">把还不熟悉的单词，慢慢变成老朋友</p>
      </div>
      <div class="meta">
        <span class="chip">📗 待复习 {{ words.length }} 词</span>

      </div>
    </header>

    <p v-if="loading" class="card" role="status">正在整理待复习的单词…</p>
    <div v-else-if="errorText" class="card" role="alert">{{ errorText }} <button class="pill" @click="load">重试</button></div>

    <div v-else-if="!words.length" class="card empty">
      <img src="/illustrations/wrong-review.webp" alt="" />
      <h2>暂时没有待复习的单词</h2>
      <p class="muted">
        闯关时还没记牢的单词，会自动收进这里。多见几次面，就会越来越熟悉。
      </p>
      <div class="actions">
        <button class="btn" @click="router.push('/home')">继续今日冒险 ></button>
        <button class="btn line" @click="router.push('/library')">去单词地图看看 ></button>
      </div>
    </div>

    <section v-else-if="book && unit" class="card">
      <h2>选一组单词复习</h2>
      <button v-if="due" class="btn line" @click="router.push({ path: '/study', query: { mode: 'review' } })">复习今天到期的 {{ due }} 词</button>
      <div class="review-picker">
        <label>词书
          <select aria-label="词书" class="field" :value="book.id" @change="selectedBookId = ($event.target as HTMLSelectElement).value; selectedUnitId = ''">
            <option v-for="item in groups" :key="item.id" :value="item.id">{{ item.title }}</option>
          </select>
        </label>
        <label>单元
          <select aria-label="单元" class="field" :value="unit.id" @change="selectedUnitId = ($event.target as HTMLSelectElement).value">
            <option v-for="item in book.units" :key="item.id" :value="item.id">{{ item.title }} · {{ item.items.length }} 词</option>
          </select>
        </label>
      </div>
      <ul class="word-list">
        <li v-for="word in unit.items" :key="word.id">
          <strong lang="en">{{ word.spelling }}</strong>
          <span class="muted">{{ word.meaning }}</span>
        </li>
      </ul>
      <button class="btn" @click="router.push({ path: '/study', query: { mode: 'review', unitId: unit.id } })">
        开始复习这 {{ unit.items.length }} 个词
      </button>
    </section>

    <div class="card tips">
      <h3>让单词住进记忆里</h3>
      <div class="tip-grid">
        <div>
          <div class="icon">🎧</div>
          <strong>听一听</strong>
          <p class="muted">用声音加深印象，记得更牢</p>
        </div>
        <div>
          <div class="icon">🗣</div>
          <strong>读一读</strong>
          <p class="muted">开口读出单词，让记忆更清晰</p>
        </div>
        <div>
          <div class="icon">📅</div>
          <strong>隔天再见一面</strong>
          <p class="muted">过一段时间再复习，记得更长久</p>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.review-picker { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(230px,100%),1fr)); gap: 16px; margin: 18px 0; }
.review-picker label { font-weight: 700; }
.review-picker .field { display: block; margin-top: 6px; }
.word-list { list-style: none; padding: 0; display: grid; grid-template-columns: repeat(auto-fit,minmax(min(180px,100%),1fr)); gap: 10px; }
.word-list li { display: grid; gap: 4px; background: #f4faf6; padding: 12px 16px; border-radius: 14px; overflow-wrap: anywhere; }

.head {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: flex-start;
  margin-bottom: 18px;
}

.head h1 {
  margin: 0;
  font-size: 32px;
}

.meta {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.chip.star {
  background: var(--orange-soft);
  border-color: #f4d2a8;
}

.empty {
  text-align: center;
  padding: 42px 28px;
  background: linear-gradient(180deg, #fff 0%, #f5fbf8 100%);
}

.empty img {
  width: min(220px, 55%);
  border-radius: 24px;
  margin-bottom: 8px;
}

.empty h2 {
  margin-top: 8px;
}

.actions {
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 20px;
}

.word {
  margin-bottom: 12px;
}

.lock {
  color: #d97706;
  font-weight: 750;
}

.tips h3 {
  margin-top: 0;
}

.tip-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 16px;
  margin-top: 12px;
}

.icon {
  font-size: 28px;
  margin-bottom: 8px;
}

@media (max-width: 860px) {
  .head,
  .tip-grid {
    display: grid;
    grid-template-columns: 1fr;
  }
}

</style>
