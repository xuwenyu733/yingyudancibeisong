<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { fetchChildren, fetchTextbooks, fetchToday } from '../api'
import type { Textbook, TodayTask, UnitView } from '../types/api'
import { errorMessage, gradeLabel } from '../utils/format'

const books = ref<Textbook[]>([])
const task = ref<TodayTask | null>(null)
const loading = ref(true)
const errorText = ref('')
const router = useRouter()
const stage = ref<'primary' | 'junior'>(
  (localStorage.getItem('wq_stage') as 'primary' | 'junior') || 'primary',
)
const grade = ref(3)
const volume = ref('全部')
const keyword = ref('')

const gradeOptions = computed(() =>
  stage.value === 'junior' ? [7, 8, 9] : [1, 2, 3, 4, 5, 6],
)
const filteredByStage = computed(() =>
  books.value.filter((item) =>
    stage.value === 'junior' ? item.grade >= 7 : item.grade <= 6,
  ),
)
const volumes = computed(() => {
  const set = new Set(
    filteredByStage.value.map((item) => item.volume).filter(Boolean),
  )
  return ['全部册别', ...set]
})
const filtered = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  return filteredByStage.value.filter((item) => {
    if (grade.value && item.grade !== grade.value) return false
    if (volume.value !== '全部' && volume.value !== '全部册别' && item.volume !== volume.value) {
      return false
    }
    if (!q) return true
    return (
      item.name.toLowerCase().includes(q) ||
      item.publisher.toLowerCase().includes(q) ||
      item.units.some((unit) => unit.title.toLowerCase().includes(q))
    )
  })
})

function showAllBooks() {
  grade.value = 0
  volume.value = '全部'
  keyword.value = ''
  selectedBookId.value = ''
}
const selectedBookId = ref('')
const currentBook = computed(() => {
  const id = task.value?.textbook?.id
  return filtered.value.find(item => item.id === selectedBookId.value) || filtered.value.find(item => item.id === id) || filtered.value[0] || null
})
// Keep the active lesson in view even when it is beyond the first four units.
const currentUnitId = computed(() => currentBook.value && currentBook.value.id === task.value?.textbook?.id
  ? task.value.unit?.id : undefined)
const mapUnits = computed(() => {
  const units = currentBook.value?.units || []
  const current = units.findIndex(unit => unit.id === currentUnitId.value)
  const start = Math.max(0, Math.min(current - 1, units.length - 4))
  return units.slice(start, start + 4)
})

const totalWords = computed(() =>
  currentBook.value?.units.reduce((sum, unit) => sum + unit.wordCount, 0) || 0,
)
const nextBooks = computed(() =>
  filtered.value.filter((item) => item.id !== currentBook.value?.id),
)

onMounted(loadBooks)
function loadBooks() {
  errorText.value = ''
  loading.value = true
  fetchChildren()
    .then(async (children) => {
      const [textbookResult, today] = await Promise.all([fetchTextbooks(), fetchToday()])
      books.value = textbookResult.items
      task.value = today
      const current =
        children.items.find((item) => item.id === children.currentChildId) || children.items[0]
      if (current) {
        grade.value = current.grade
        stage.value = current.grade >= 7 ? 'junior' : 'primary'
      } else if (!gradeOptions.value.includes(grade.value)) {
        grade.value = gradeOptions.value[0]
      }
    })
    .catch((error: unknown) => {
      errorText.value = errorMessage(error)
    }).finally(() => { loading.value = false })
}

function switchStage(next: 'primary' | 'junior') {
  stage.value = next
  grade.value = 0
  volume.value = '全部'
}

function openUnit(unit: UnitView) {
  if (unit.locked) {
    void router.push('/parent')
    return
  }
  void router.push({ path: '/study', query: { unitId: unit.id } })
}
</script>

<template>
  <section class="page page-wide">
    <header class="head">
      <div>
        <h1>选一本单词书，开启新地图 ☀</h1>
        <p class="muted">找到和课堂同步的内容，让每次学习更有方向</p>
      </div>
      <label class="search">
        <span>🔍</span>
        <input aria-label="搜索教材或单元" v-model="keyword" placeholder="搜索教材、出版社或单元" />
      </label>
    </header>

    <div class="filters">
      <div class="stage-switch">
        <button
          class="stage-item"
          :class="{ active: stage === 'primary' }"
          type="button"
          @click="switchStage('primary')"
        >
          小学
        </button>
        <button
          class="stage-item"
          :class="{ active: stage === 'junior' }"
          type="button"
          @click="switchStage('junior')"
        >
          初中
        </button>
      </div>
      <label class="select-pill">
        <select aria-label="年级" v-model.number="grade">
          <option :value="0">全部年级</option>
          <option v-for="item in gradeOptions" :key="item" :value="item">{{ gradeLabel(item) }}</option>
        </select>
        <span class="chevron">▾</span>
      </label>
      <label class="select-pill">
        <select aria-label="册别" v-model="volume">
          <option v-for="item in volumes" :key="item" :value="item === '全部册别' ? '全部' : item">
            {{ item }}
          </option>
        </select>
        <span class="chevron">▾</span>
      </label>
      <button class="all-link" type="button" @click="showAllBooks">查看全部教材</button>
    </div>

    <div v-if="errorText" class="card" role="alert">{{ errorText }} <button class="btn line" @click="loadBooks">重新加载词书</button></div>
    <div v-else-if="loading" class="card" role="status">正在读取词书…</div>
    <div v-else-if="!currentBook" class="card">当前筛选下暂无教材。 <button class="btn line" @click="showAllBooks">清除筛选</button></div>
    <div v-else class="board">
      <div class="card current">
        <div class="book-head">
          <img class="cover" src="/illustrations/story-book.svg" alt="" />
          <div>
            <h2>{{ currentBook.name }}</h2>
            <p class="muted">{{ currentBook.publisher }} · {{ gradeLabel(currentBook.grade) }}{{ currentBook.volume }}</p>
          </div>
        </div>
        <div class="row muted">
          <span>{{ currentBook.units.length }} 个单元 · 共 {{ totalWords }} 个单词</span>
        </div>


        <button
          v-for="(unit, index) in currentBook.units"
          :key="unit.id"
          class="unit"
          @click="openUnit(unit)"
        >
          <div>
            <strong>Unit {{ index + 1 }} · {{ unit.title }}</strong>
            <span class="muted">{{ unit.wordCount }} 词</span>
          </div>
          <span :class="unit.locked ? 'lock' : 'go'">
            {{ unit.locked ? '待解锁' : unit.id === currentUnitId ? '继续闯关 >' : '去闯关 >' }}
          </span>
        </button>
      </div>

      <aside class="card map">
        <h3>冒险地图</h3>
        <div class="path">
          <button type="button" @click="openUnit(unit)"
            v-for="unit in mapUnits"
            :key="unit.id"
            class="node"
            :class="{ active: !unit.locked && unit.id === currentUnitId, locked: unit.locked }"
          >
            <span>{{ unit.locked ? '🔒' : unit.id === currentUnitId ? '🦊' : '📍' }}</span>
            <strong>{{ unit.title }}</strong>
            <small>{{ unit.locked ? '待解锁' : unit.id === currentUnitId ? '当前学习' : '可挑战' }}</small>
          </button>
        </div>
      </aside>
    </div>

    <div v-if="currentBook && !loading && !errorText" class="next">
      <h3>🛤 下一段旅程</h3>
      <div class="next-grid" :class="{ single: !nextBooks.length }">
        <article v-for="book in nextBooks" :key="book.id" class="card next-card">
          <img class="cover small" src="/illustrations/story-book.svg" alt="" />
          <strong>{{ book.name }}</strong>
          <span class="muted">{{ book.publisher }} · {{ book.volume }}</span>
          <button class="btn line" type="button" @click="selectedBookId = book.id" :aria-label="'查看' + book.name">查看单元 ›</button>
        </article>
        <article v-if="!nextBooks.length" class="card next-card">
          <strong>已显示当前筛选的全部教材</strong>
          <span class="muted">可以切换年级或册别，看看其他词书。</span>
        </article>
      </div>
      <p class="muted foot">
        <router-link to="/parent">请家长调整学习教材 ›</router-link>
      </p>
    </div>
  </section>
</template>

<style scoped>
.head {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: flex-start;
  margin-bottom: 16px;
}

.head h1 {
  margin: 0;
  font-size: 30px;
}

.search {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 240px;
  height: 44px;
  padding: 0 14px;
  border-radius: 999px;
  background: #fff;
  border: 1.5px solid var(--line);
}

.search input {
  border: 0;
  outline: none;
  width: 100%;
  background: transparent;
}

.filters {
  display: flex;
  flex-wrap: nowrap;
  gap: 8px;
  align-items: center;
  width: 100%;
  margin-bottom: 18px;
  overflow: hidden;
}

.stage-switch {
  display: inline-flex;
  align-items: center;
  padding: 3px;
  border-radius: 999px;
  background: #eef3f0;
  border: 1.5px solid var(--line);
  flex: 0 1 auto;
  min-width: 0;
}

.stage-item {
  min-width: 0;
  height: 32px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #6b7c8f;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}

.stage-item.active {
  background: #2eb086;
  color: #fff;
}

.select-pill {
  position: relative;
  display: inline-flex;
  align-items: center;
  height: 36px;
  flex: 1 1 0;
  min-width: 0;
  max-width: 128px;
  padding: 0 24px 0 10px;
  border-radius: 999px;
  background: #fff;
  border: 1.5px solid var(--line);
}

.select-pill select {
  appearance: none;
  border: 0;
  outline: none;
  background: transparent;
  width: 100%;
  min-width: 0;
  height: 100%;
  font-size: 12px;
  font-weight: 650;
  color: #1d3557;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chevron {
  position: absolute;
  right: 8px;
  color: #8a94a6;
  font-size: 11px;
  pointer-events: none;
}

.all-link {
  margin-left: 2px;
  border: 0;
  background: transparent;
  color: #249672;
  font-size: 12px;
  font-weight: 750;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 120px;
  cursor: pointer;
  flex: 0 1 auto;
  min-width: 0;
  padding: 0;
}

.board {
  display: grid;
  grid-template-columns: 1.2fr 0.8fr;
  gap: 16px;
  align-items: start;
}

.book-head {
  display: flex;
  gap: 14px;
  align-items: center;
  margin-bottom: 14px;
}

.cover {
  width: 64px;
  height: 80px;
  border-radius: 14px;
  display: grid;
  place-items: center;
  background: linear-gradient(160deg, #dff4ea, #fff4df);
  font-size: 28px;
}

.cover.small {
  width: 48px;
  height: 60px;
  font-size: 22px;
}

.unit {
  width: 100%;
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 12px;
  padding: 14px 0 0;
  border: 0;
  border-top: 1px solid #eef2f7;
  background: transparent;
  text-align: left;
}

.unit strong,
.unit .muted {
  display: block;
}

.go {
  color: var(--brand-dark);
  font-weight: 750;
}

.lock {
  color: #9aa7b5;
  font-weight: 700;
}

.map {
  min-height: 360px;
  background:
    linear-gradient(180deg, #f7fcf9 0%, #eef7f2 100%);
}

.path {
  display: grid;
  gap: 14px;
  margin-top: 16px;
}

.node {
  display: grid;
  grid-template-columns: 36px 1fr;
  gap: 4px 12px;
  padding: 12px;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.8);
  border: 1px solid var(--line);
}

.node span {
  grid-row: span 2;
  font-size: 22px;
  display: grid;
  place-items: center;
}

.node.active {
  border-color: var(--brand);
  background: var(--brand-soft);
}

.node.locked {
  opacity: 0.65;
}

.node small {
  color: var(--muted);
}

.next {
  margin-top: 22px;
}

.next-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
  margin-top: 12px;
}

.next-card {
  display: grid;
  gap: 8px;
  margin: 0;
}

.foot {
  margin-top: 14px;
}

.foot a {
  color: var(--brand-dark);
  font-weight: 700;
}

@media (max-width: 960px) {
  .board,
  .next-grid,
  .head {
    grid-template-columns: 1fr;
    display: grid;
  }
}

.filters { flex-wrap:wrap; overflow:visible; }
.stage-item { min-height:40px; height:auto; }
.stage-item.active { background:var(--brand); }
.select-pill { min-width:100px; height:44px; }
.stage-item:focus-visible,.select-pill:focus-within,.search:focus-within { outline: 3px solid #226d9a; outline-offset: 2px; }

.search {height:48px;border-radius:16px;min-width:0;max-width:100%;}
.search input {width:100%;min-width:0;}
.cover {object-fit:contain;background:#e1f2ff;padding:5px;flex:none;}
.book-head > div,.unit > div,.board > * {min-width:0;}
.board {align-items:stretch;}
.filters {gap:12px;}
.unit {background:#f3f8f6;gap:12px;padding:14px;border-radius:16px;border:1px solid #e2efe8;color:var(--ink);}
.go,.lock {font-size:14px;flex:none;}
.lock {color:#586974;}
.map {min-height:256px;padding-bottom:124px;background:#e7f8f4 url('/illustrations/trail.svg') bottom center / 100% auto no-repeat;}
.map h3 {margin-top:0;}
.node {width:100%; text-align:left;color:var(--ink);background:#fff;}
.node.locked {opacity:1;color:#546973;}
.node.active {background:#f8fff7;}
.unit:hover,.node:hover {border-color:var(--brand);}
.next-grid.single {grid-template-columns:1fr;}
.next-grid.single .next-card {background:transparent;box-shadow:none;border:1px dashed #afccc2;padding:16px 20px;}
@media(max-width:960px){.map {min-height:0;padding-bottom:24px;background-size:190px auto;} .node {background:#fff;}}
</style>
