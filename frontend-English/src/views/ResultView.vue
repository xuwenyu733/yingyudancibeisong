<script setup lang="ts">
import { useRevisit } from "../utils/revisit"
import { validPracticeReceipt } from "../utils/practice-recap"

import { useResultAction } from '../utils/today-plan'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { activityLabel, roomActivity, roomTaskCompleted, type RoomActivity } from '../utils/room-lesson'
import { readResultReceipt, resultOnlyOnPage } from '../utils/practice-storage'
import { checkedFirstEvidence, firstAnswerText, practiceBreakdown, practiceHighlight, retestAction, reviewMistake, reviewPreviewText, type PracticeRecap } from '../utils/practice-recap'
import { useSessionStore } from '../stores/session'
import { useRoute, useRouter } from 'vue-router'

const route = useRoute()
const router = useRouter()
function backToTasks() {
  const to = route.query.from === 'tasks' ? '/partner/tasks' : '/partner'
  if (window.history.state?.back?.split('?')[0] === to) router.back()
  else void router.replace(to)
}
const session = useSessionStore()
const resultHeading = ref<HTMLHeadingElement | null>(null)
const recap = ref<PracticeRecap | null>(null)
const activity = computed(() => roomActivity(recap.value?.roomActivity))
const temporary = ref(false)
const completedActivity = ref<RoomActivity>()
const followUp = useResultAction()
const { action } = followUp
const {selected,warning,checking,playable,toggle,begin,retrieve,reset,pronounce,playing,hint,cancel}=useRevisit(()=>recap.value,id=>void router.push({path:'/study',query:{mode:'review',selection:id}}))
onUnmounted(cancel)
function refreshReceipt(event?: Event) {
  const id = route.query.receipt
  if(recap.value?.sessionId!==id)reset()
  recap.value = typeof id === 'string' ? readResultReceipt(id) : null
  followUp.refresh(recap.value, event?.type === 'storage' && (event as StorageEvent).key?.startsWith('wq-practice-recap-v1:'))
  temporary.value = !!recap.value && resultOnlyOnPage(recap.value)
  completedActivity.value = activity.value && roomTaskCompleted(activity.value) ? activity.value : undefined
}
watch(() => [route.query.receipt, session.token, session.profileVersion], () => refreshReceipt(), { immediate:true })
onMounted(() => {
  window.addEventListener('storage', refreshReceipt)
  const state = window.history.state
  if (state?.focusStudyResult !== true) return
  window.history.replaceState({ ...state, focusStudyResult: false }, '')
  resultHeading.value?.focus()
})
onUnmounted(() => window.removeEventListener('storage', refreshReceipt))
const highlight = computed(() => practiceHighlight(recap.value, completedActivity.value))
const result = computed(() => recap.value?.result)
const breakdown = computed(() => practiceBreakdown(result.value))
const receiptRequested=computed(()=>!!route.query.receipt)
const linkIncomplete=computed(()=>!receiptRequested.value && ('total' in route.query || 'correct' in route.query))
const correct = computed(() => result.value?.correct ?? Number(route.query.correct))
const total = computed(() => result.value?.total ?? Number(route.query.total))
const valid = computed(() => (!('receipt' in route.query) || !!recap.value) && (!!recap.value || /^\d+$/.test(String(route.query.correct)) && /^\d+$/.test(String(route.query.total))) && Number.isSafeInteger(correct.value) && Number.isInteger(total.value) && total.value > 0 && correct.value >= 0 && correct.value <= total.value)
const retest = computed(() => retestAction(recap.value))
const isAssessment = computed(() => !!result.value?.assessment)
const assessmentDays = computed(() => result.value?.assessmentDays ?? 7)
const isReview = computed(() => result.value?.mode === 'review')
const nextReview = computed(() => reviewPreviewText(result.value?.nextReview))
const first = computed(() => checkedFirstEvidence(recap.value,correct.value))
function practiceUntested() {
  refreshReceipt();
  const part = result.value?.coverage;
  if (!part?.remaining || !recap.value) return;
  void router.push({ path:'/study', query:{ mode:'review', focus:'unitExtra', unitId:part.unitId } });
}

function again() {
  const target = followUp.destination()
  if (target === 'home' || target === 'unitReview') void router.push(target === 'home' ? '/home' : '/home?section=review')
  else void router.push({ path:'/study', query:{ focus:'today', mode:target === 'dailyReview' ? 'review' : undefined } })
}
const accuracy = computed(() =>
  total.value === 0 ? 0 : Math.round((correct.value / total.value) * 100),
)
</script>

<template>
  <section class="result-page">
    <div v-if="!valid" class="card result">
      <h1 ref="resultHeading" tabindex="-1">{{linkIncomplete?"成绩链接不完整":"还没有练习结果"}}</h1><span class="muted" v-if="route.query.receipt">这台设备暂时没有这组明细，请核对当前档案。</span><span class="muted" v-else>{{linkIncomplete?"原链接中的题数或答对数有误，请回到学习页查看记录。":"完成一组练习后，就可以在这里查看表现。"}}</span><button v-if="validPracticeReceipt(route.query.receipt)" class="btn line" :disabled="checking" @click="retrieve(route.query.receipt,refreshReceipt)">{{checking?"正在核对…":"核对本组成绩"}}</button><span v-if="warning" role="status">{{warning}}</span>
      <router-link to="/home" class="btn">回到今日冒险</router-link>
    </div>
    <div v-else class="card result">
      <div v-if="!recap" class="kicker">旧版成绩预览</div>
      <div v-else class="kicker">{{ result?.unitTest ? result.unitTest.title : isAssessment ? assessmentDays + ' 天记忆小测完成' : isReview ? '复习完成' : '本关完成' }}</div>
      <div v-if="highlight" id="practice-highlight" class="highlight">
        <img src="/illustrations/study-card.webp" alt="" />
        <div><strong>{{ highlight.title }}</strong><div class="tip">{{ highlight.tip }}</div></div>
      </div>
      <div v-else class="score" :style="{ '--accuracy': accuracy + '%' }"><span>{{ accuracy }}%</span></div>
      <h1 ref="resultHeading" tabindex="-1" :aria-describedby="highlight ? 'practice-highlight' : undefined">答对 {{ correct }} / {{ total }}</h1>
      <p v-if="recap && route.query.alreadyCompleted === '1'" class="muted" role="status">这组练习已提交，以下是先前保存的结果。</p>
      <p v-if="!recap" class="muted">这条旧链接只有分数。回到首页可查看当前档案的学习记录。</p>
      <p v-if="temporary" class="muted" role="status">练习已经提交。本机空间不足，刷新后可能无法回看这份详情。</p>
      <p v-if="highlight && !isAssessment && !result?.unitTest" class="muted">首次作答 · 正确率 {{ accuracy }}%</p>
      <p v-if="result?.unitTest" class="muted">每个单元只记录一次测试成绩。错词可以反复练习，不会改写这次分数。</p>
      <p v-if="isAssessment" class="muted">这次小测的结果已记到家长周报。</p>
      <p v-if="firstAnswerText(first)">{{ firstAnswerText(first) }}</p>
      <p v-if="recap?.correctionCounts?.choice" class="muted">再试时从选项里认对 {{ recap.correctionCounts.choice }} 词</p>
      <p v-if="recap?.correctionCounts?.hint" class="muted">再试时借提示改对 {{ recap.correctionCounts.hint }} 词</p>
      <p v-if="recap?.correctionCounts?.reading" class="muted">再试时改看提示答对 {{ recap.correctionCounts.reading }} 词</p>
      <p v-if="breakdown">{{ breakdown }}</p>
      <p v-if="result?.priorSubmission" role="status" class="muted">另一页已交过不同答案，当前显示第一次交卷的成绩，没有重复结算。</p>
        <p v-if="result?.submittedDay" class="muted">跨日补交 · 计入原练习日 {{result.day}}，于 {{result.submittedDay}} 同步。</p>
        <p v-if="result?.archivedScore" class="muted">词表有过调整。成绩保留交卷时的题目，覆盖进度按当前可学词计算。</p>
        <p v-if="result?.activeSeconds && result.activeSeconds>0" class="muted">本次有效练习约 {{Math.ceil(result.activeSeconds/60)}} 分钟，按前台操作估算。</p>
        <p v-if="result?.uncreditedAnswers" class="muted">其中 {{ result.uncreditedAnswers }} 题已保存为巩固练习。</p>
      <p v-if="result && !isAssessment && (result.earnedPoints ?? 0) > 0" class="points-earned">+{{ result.earnedPoints }} 商城积分</p>
      <p v-if="result && !isAssessment && (result.earnedPoints ?? 0) > 0" class="muted">进屋时会同步同额小屋积分，两边可以分开使用。</p>
      <p v-if="isAssessment && result?.independentCorrect != null" class="muted">首答独立答对 {{ result.independentCorrect }} 词</p>
      <p v-if="result?.lateSyncPending" class="muted balance">其中 {{ result.lateSyncPending }} 词在截止后收到。设备显示按时完成，时间待核实，暂不计入按时成绩。</p>
      <p v-if="isAssessment && result?.outsideWindow && (result?.outsideWindow || 0) > (result?.lateSyncPending || 0)" class="muted balance">另有 {{ (result?.outsideWindow || 0) - (result?.lateSyncPending || 0) }} 词在截止后提交，周报单独记录。</p>
      <p v-if="result?.changedWords" class="muted balance">词库有更新，{{ result.changedWords }} 题按原题核对，不改变新词进度。</p>
      <p v-if="result?.reducedRewards" class="muted balance">同一天重复认对同一个旧词或借提示答对，依次得 5、2、0 分。自己独立写对仍得 5 分。</p>
      <div v-if="result?.coverage" class="unit-coverage">
        <p>单元覆盖 {{ result.coverage.tested + result.coverage.extra }} / {{ result.coverage.total }} 词</p>
        <p class="muted">正式测试 {{ result.coverage.tested }} 词，另外已练 {{ result.coverage.extra }} 词。补练不改原成绩。</p>
        <button type="button" v-if="result.coverage.remaining" class="btn line" @click="practiceUntested">补练未测词 · 还剩 {{ result.coverage.remaining }} 词</button>
      </div>
      <p v-if="nextReview" class="muted next-review">{{ nextReview }}。</p>
      <p v-if="completedActivity" class="muted">小屋任务已完成。</p>
      <details v-if="recap?.wrongs.length" :key="recap.sessionId" :open="!!(isAssessment || result?.unitTest) && recap.wrongs.length <= 3" class="mistakes">
        <summary>看看首答错的 {{ recap.wrongs.length }} 个词</summary>
        <div v-for="item in recap.wrongs" :key="item.wordId + item.exercise" class="mistake">
          <strong lang="en">{{ item.spelling }}</strong> · {{ item.meaning }}
          <div class="muted">{{ item.userAnswer && item.userAnswer !== '—' ? '第一次答了「' + item.userAnswer + '」' : '第一次没想起来' }}</div>
          <div v-if="reviewMistake(item)" class="fix-suggestion">{{ reviewMistake(item) }}</div>
          <template v-if="!item.unavailable"><button class="word-sound" v-if="item.audioUrl" :aria-label="'听发音 '+item.spelling" @click="pronounce(item)">听发音</button><button class="word-sound" v-if="item.audioUrl" :aria-label="'慢速听 '+item.spelling" @click="pronounce(item,true)">慢速听</button><button class="word-sound" :aria-pressed="selected.includes(item.wordId)" @click="toggle(item.wordId)">{{selected.includes(item.wordId)?"已选择":"选入复习"}}</button><span v-if="playing===item.wordId" role="status">{{hint}}</span></template><span v-else>词条已更新，保留原成绩，暂不重练。</span>
        </div>
      </details>
      <button v-if="route.query.from === 'tasks' || route.query.from === 'partner'" type="button" class="btn line" @click="backToTasks">
        {{ route.query.from === 'tasks' ? '返回任务列表' : '返回今日任务' }}
      </button>
      <router-link to="/home" class="btn">完成，回到首页</router-link>
      <div class="actions">
        <router-link v-if="activity" class="btn line" :to="{ path: '/partner', query: { activity, returnReceipt: recap?.sessionId }, state: { openRoomForReceipt: recap?.sessionId || '' } }">{{ completedActivity ? '回看小屋任务' : activityLabel(activity) }}</router-link>
        <router-link v-else class="btn line" to="/partner">去伙伴小屋</router-link>
        <button v-if="recap" type="button" class="btn line" @click="again">{{ action.label }}</button>
        <span v-if="warning" role="status">{{warning}}</span><button class="btn line" v-if="selected.length" @click="begin">只练选中 {{selected.length}} 词</button><router-link v-if="recap && playable.length" :to="{path:'/study',query:{mode:'review',focus:retest.focus,retestReceipt:recap.sessionId}}" class="btn line">{{ retest.label }}</router-link>
      </div>
    </div>
  </section>
</template>

<style scoped>
.fix-suggestion { display:block; margin-top:5px; font-size:15px; line-height:1.55; color:var(--wq-accent, #18684d); overflow-wrap:anywhere; }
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
  width: min(540px, 100%);
  min-width: 0;
  text-align: center;
  padding: clamp(18px,4vw,32px) clamp(14px,4vw,28px);
  margin: 0;
}

.result h1:focus-visible { outline: 3px solid var(--brand-dark); outline-offset: 4px; }

.highlight {
  display: flex;
  align-items: center;
  gap: 8px;
  text-align: left;
  background: linear-gradient(110deg, #fff4d8, #e9f8ed);
  border-radius: 18px;
  padding: 14px 16px 14px 0;
  margin: 14px 0;
  color: #135840;
  overflow-wrap: anywhere;
}
.highlight strong { font-size: clamp(18px, 2.2vw, 22px); line-height: 1.4; }
.highlight img { width: 31%; min-width: 64px; mix-blend-mode: multiply; }
.highlight + h1 { font-size: 21px; margin: 14px 0 6px; }
.tip { margin-top: 6px; color: #465e51; font-size: 15px; }
.result p { margin-block: 10px; line-height: 1.55; }
.score {
  font-size: 72px;
  font-weight: 800;
  color: var(--brand);
  line-height: 1;
  margin: 8px 0;
}

.mistakes {
  margin: 16px 0;
  background: #f2f9f6;
  border-radius: 16px;
  text-align: left;
  overflow-wrap: anywhere;
}
.mistakes summary { padding: 14px 18px; font-weight: 700; color: var(--brand-dark); cursor: pointer; }
.mistake { border-top: 1px solid #dcece4; padding: 10px 18px; line-height: 1.55; }
.mistake strong { font-size: 1.15em; }
.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 12px;
  margin-top: 8px;
}
.result {background:linear-gradient(155deg,#fffae9,white 32%,white 77%,#effbf6);border:1px solid #cbe6dc;}
.result .kicker {font-size:14px;display:inline-flex;padding:6px 14px;border-radius:24px;align-items:center;background:#e1f6ef;color:#0b6755;}
.score {width:clamp(110px,24vw,142px);height:clamp(110px,24vw,142px);border-radius:50%;background:#dbf3eb;
  background:conic-gradient(#087864, #39ae87 var(--accuracy), #e0eee9 var(--accuracy));position:relative;margin:18px auto;display:grid;place-items:center;
  color:#075e52;font-size:clamp(30px,7vw,41px);letter-spacing:-.04em;isolation:isolate;}
.score::before {content:"";position:absolute;inset:9px;background:white;z-index:-1;border-radius:50%;}
.highlight {border:1px solid #d6e8d4;}

.result-page {background:linear-gradient(130deg,#e7f9f1,#f4f9f7 55%,#fff2d6);padding:24px 16px;}
.result {width:min(100%,620px);max-width:100%;padding:clamp(20px,3vw,36px);border-radius:28px;box-shadow:0 7px 0 #d6e8df,0 20px 60px #17412a12;}
.actions {margin-top:16px;}
.result > .btn {width:100%;margin-top:12px;}
.actions .btn {flex:auto;}
.points-earned {display:inline-block;margin-left:10px;background:#fff0cf;padding:4px 12px;border-radius:24px;color:#914909;font-weight:750;}
.result .next-review {background:#ecf7f3;color:#075b4d;padding:8px;border-radius:12px;}
.result .highlight + h1 {font-size:clamp(24px,3vw,31px);}
.unit-coverage{display:grid;gap:6px;margin:14px 0;padding:14px;border:1px solid #b0d7c9;border-radius:16px;color:#154e42;background:#f3fbf8;text-align:left}
.unit-coverage>*{margin:0;line-height:1.5}
.unit-coverage .btn{min-height:44px;margin:2px 0 0}
.word-sound{display:inline-flex;align-items:center;justify-content:center;min-height:44px;margin:5px 6px 2px 0;border:1px solid #b7dacf;background:#effaf6;border-radius:12px;color:#164941;font-size:14px;padding:6px 10px;cursor:pointer}.word-sound[aria-pressed=true]{background:#12634f;color:white}
</style>
