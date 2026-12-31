<script setup lang="ts">
import { weeklyAccuracy, weeklyWordNote } from '../utils/weekly-poster';
import LearningEvidence from '../components/LearningEvidence.vue';
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { useWeeklySnapshot } from '../utils/weekly-snapshot'
import type { WeeklyReport } from '../types/api'
import { errorMessage } from '../utils/format'
import { createWeeklyPosterDataUrl } from '../utils/poster'
import { useGuardianPage } from '../utils/use-guardian-page'

import { rememberWordSelection } from "../utils/practice-storage"
import { useRouter } from 'vue-router'
const router=useRouter()
const report = ref<WeeklyReport | null>(null)
const errorText = ref('')
const posterUrl = ref('')
const familyPoster = ref(false)
const making = ref(false)
const snapshot = useWeeklySnapshot(report, () => { posterUrl.value = '' })
async function dismissPoster() {
  const profile=scope.start()
  if(!profile)return
  const family=familyPoster.value
  posterUrl.value=''
  errorText.value=''
  await nextTick()
  if(scope.current(profile))document.getElementById(family?'make-family-poster':'make-public-poster')?.focus()
}
const { checkedAt, stale, checking } = snapshot
const previewPanel = ref<HTMLElement>()
const title = computed(() =>
  report.value?.child ? `${report.value.child.nickname}的学习周报` : '学习周报',
)
const maxCount = computed(() => Math.max(1, ...(report.value?.daily.map((item) => item.count) || [1])))

function barHeight(count: number) {
  return `${count ? Math.max(3, Math.round((count / maxCount.value) * 120)) : 0}px`
}

const wrongSelection=computed(()=>report.value?.wrongTop.flatMap(item=>!item.retired && !item.revised && item.id?[item.id]:[]).slice(0,20)??[])
function reviewWeekly(){
  const owner=scope.start()
  if(!owner || stale.value || checking.value || !wrongSelection.value.length || report.value?.child?.id!==owner.childId)return
  try{
    const selection=rememberWordSelection(wrongSelection.value)
    void router.push({path:'/study',query:{mode:'review',selection}})
  }catch{errorText.value='暂时不能打开，请检查存储后重试。'}
}
async function makePoster(familyOnly = false) {
  const profile = scope.start()
  if (!profile || !report.value || making.value) return
  making.value = true
  errorText.value = ''
  try {
    posterUrl.value = ''
    if (!await snapshot.refresh(profile.childId, () => scope.current(profile)) || !scope.current(profile)) return
    familyPoster.value = familyOnly
    posterUrl.value = createWeeklyPosterDataUrl({
      familyOnly,
      title: title.value,
      report: report.value,
    })
    await nextTick()
    if (!scope.current(profile)) return
    previewPanel.value?.focus({ preventScroll: true })
    previewPanel.value?.scrollIntoView({ block: 'start' })
  } catch (error) {
    errorText.value = errorMessage(error)
  } finally {
    if (scope.current(profile)) making.value = false
  }
}

function downloadPoster() {
  if (!scope.start() || !posterUrl.value || stale.value || checking.value) return
  const link = document.createElement('a')
  link.href = posterUrl.value
  link.download = (familyPoster.value ? '家庭学习周报' : '单词成长周记')+'-'+(report.value?.period.start||'')+'-'+(report.value?.period.end||'')+'.png'
  link.click()
}

const scope = useGuardianPage(() => {
  snapshot.clear()
  making.value = false
  errorText.value = ''
}, async (_, profile) => {
  await snapshot.refresh(profile.childId, () => scope.current(profile), true)
}, profile => { if (!making.value) void snapshot.refresh(profile.childId, () => scope.current(profile)) })
const { loading, loadError, load } = scope
function refreshReport() {
  const profile=scope.start();
  if (profile && !making.value) void snapshot.refresh(profile.childId, () => scope.current(profile));
}
onMounted(scope.show)
onUnmounted(scope.hide)
</script>

<template>
  <section class="page">
    <router-link class="pill" to="/parent">‹ 返回家长中心</router-link>
    <p v-if="loadError" class="card" role="alert">{{ loadError }} <button class="btn line" @click="load">重新加载周报</button></p>
    <p v-if="loading" role="status" class="card">正在读取周报…</p>
    <div v-if="report" class="card weekly">
      <div class="kicker">近 7 天</div>
      <h1>{{ title }}</h1>
      <p class="muted" role="status">
        {{ checking ? '正在核对最新周报…' : stale ? '暂时无法更新，已暂停生成海报。以下记录截至 ' + checkedAt : '最后核对 ' + checkedAt }}
        <button class="pill" :disabled="checking || making" @click="refreshReport">刷新周报</button>
      </p>
      <div class="stats">
        <div><div class="num">{{ report?.studiedCount || 0 }}</div><div class="muted">词次</div></div>
        <div><div class="num">{{ weeklyAccuracy(report) }}</div><div class="muted">正确率</div></div>
        <div><div class="num">{{ report?.streak || 0 }}</div><div class="muted">连续天数</div></div>
      </div>
      <div v-if="report && !report.studiedCount" class="empty-week">
        {{ report.assessmentOnlyDays ? '已完成记忆小测，普通练习为 0 词次。' : report.contextEvidence?.length ? '已参加小屋英语任务，普通练习为 0 词次。' : '近 7 天暂无普通练习词次。' }}
        记忆小测和小屋任务单独统计。
      </div>
      <div v-else class="bars" aria-label="每天的练习词次">
        <div v-for="item in report?.daily || []" :key="item.date" class="bar-col">
          <strong>{{ item.count }}</strong>
          <div class="bar" :style="{ height: barHeight(item.count) }" />
          <span>{{ item.date.slice(5) }}</span>
        </div>
      </div>
      <p class="muted poster-note">分享版只展示练习量和天数。家庭版含昵称、正确率和错词，请留给家人查看。</p>
      <div class="poster-options">
        <button id="make-public-poster" class="btn" :disabled="making" @click="makePoster(false)">生成分享海报</button>
        <button id="make-family-poster" class="btn line" :disabled="making" @click="makePoster(true)">生成家庭海报</button>
      </div>
      <p v-if="making" role="status">正在生成海报…</p>
      <p v-if="errorText" role="alert">{{ errorText }}</p>
    </div>
    <section v-if="posterUrl" ref="previewPanel" class="card preview" tabindex="-1" aria-label="海报预览">
      <div class="preview-head">
        <h2>{{familyPoster?'家庭海报':'分享海报'}}</h2>
        <button class="btn line" @click="dismissPoster">收起海报</button>
        <button class="btn" :disabled="checking || stale" @click="downloadPoster">下载 PNG</button>
      </div>
      <p class="muted">{{ familyPoster ? '家庭版含昵称和练习记录，请妥善保管。' : '分享版已隐藏昵称、正确率和错词。' }}下载后不会自动分享。</p>
      <img class="poster" :src="posterUrl" :alt="familyPoster ? title : '单词成长周记'" width="600" height="900" />
    </section>
    <LearningEvidence :report="report" />
    <div v-if="report" class="card">
      <h2>近 7 天答错的词</h2>
      <p v-if="!report.wrongTop.length" class="muted">{{ report.wrongWordCount ? '本期有错词，暂时无法展示词条。' : report.studiedCount ? '近 7 天的普通练习没有答错的词。' : '暂无普通练习错词。' }}</p>
      <p v-else class="muted">
        {{ report.wrongWordCount != null && report.wrongWordCount >= report.wrongTop.length ? '普通练习共答错 ' + report.wrongWordCount + ' 个词条。' : '' }}
        按答错次数列出{{ report.wrongWordCount != null && report.wrongWordCount > report.wrongTop.length ? '前' : '以下' }} {{ report.wrongTop.length }} 个，本页可直接练 {{ wrongSelection.length }} 个。
      </p>
      <div v-for="(word, index) in report.wrongTop" :key="index" class="row weak">
        <span>{{ word.spelling }} · {{ word.meaning }}{{ weeklyWordNote(word) }}</span>
        <span class="lock">答错 {{ word.wrongCount }} 次</span>
      </div>
      <p class="muted">在「今日冒险」里点「复习学过的单词」，还可以查看当前错词本。</p>
      <button v-if="wrongSelection.length" class="btn" :disabled="stale || checking" @click="reviewWeekly">先练这 {{ wrongSelection.length }} 个错词</button>
    </div>
  </section>
</template>

<style scoped>
.poster-options { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(160px,100%),1fr)); gap:10px; }
.poster-options .btn { margin:0; width:100%; min-height:46px; font-size:16px; }
.poster-note { margin:20px 0 12px; font-size:14px; line-height:1.6; }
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

.weak {display:flex;gap:14px;align-items:center;flex-wrap:nowrap;}
.weak > :first-child {min-width:0;overflow-wrap:anywhere;}
.weak .lock {white-space:nowrap;flex:none;color:#9a4911;}
.preview {scroll-margin-top:12px;}
.preview-head {display:flex;align-items:center;gap:12px;justify-content:space-between;flex-wrap:wrap;}
.preview-head > * {margin:0;}
.preview-head .btn {min-height:44px;white-space:nowrap;}
@media(max-width:480px){.preview-head > :first-child {flex-basis:100%;}.preview-head .btn{flex:1;min-width:0;padding:8px 6px;font-size:15px;}}
.poster {
  display: block;
  height: auto;
  width: min(100%, 360px);
  margin: 12px auto;
  border-radius: 16px;
  background: #eef2f7;
}
.bar {width:clamp(18px,3vw,34px);background:linear-gradient(#41ba95,#0b826c);border-radius:9px 9px 3px 3px;}
.bar-col{min-width:0;}
.weekly {background:linear-gradient(145deg,#e4f7f1,white 60%);border-color:#c9e4da;}
.stats .num {color:#095c50;font-size:clamp(21px,5.5vw,32px);}

.page > .pill {margin-bottom:16px;}
.stats > div {background:#ffffffcf;padding:16px 18px;border:1px solid #d7e8e1;border-radius:16px;}
.bars {margin:28px auto 22px;}
@media(max-width:640px){.stats>div{padding:12px 4px;text-align:center;}.stats .num{font-size:22px;}.stats .muted{font-size:12px;}.bar-col {min-width:0;font-size:10px;}.bars{gap:2px;}}
.empty-week {margin:16px 0 20px;line-height:1.65;color:#48616a;font-size:14px;}
</style>
