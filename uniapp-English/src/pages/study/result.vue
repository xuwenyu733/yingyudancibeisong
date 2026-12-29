<template>
  <view class="page">
    <view v-if="!valid" class="card result">
      <view ref="resultHeading" class="heading" role="heading" aria-level="1" tabindex="-1">{{linkIncomplete?"成绩链接不完整":"还没有练习结果"}}</view>
      <text class="muted" v-if="route.receipt">这台设备暂时没有这组明细，请核对当前档案。</text><text class="muted" v-else>{{linkIncomplete?"原链接中的题数或答对数有误，请回到学习页查看记录。":"完成一组练习后，就可以在这里查看表现。"}}</text><button v-if="validPracticeReceipt(route.receipt)" class="btn btn-line" :disabled="checking" @click="retrieve(route.receipt,refreshReceipt)">{{checking?"正在核对…":"核对本组成绩"}}</button><text v-if="warning" role="status">{{warning}}</text>
      <button class="btn" @click="home">回到今日冒险</button>
    </view>
    <template v-else>
      <view class="card result">
        <text v-if="!recap" class="kicker">旧版成绩预览</text>
        <text v-else class="kicker">{{ result?.unitTest ? result.unitTest.title : isAssessment ? assessmentDays + ' 天记忆小测完成' : isReview ? '复习完成' : '本关完成' }}</text>
        <view v-if="highlight" id="practice-highlight" class="highlight">
          <image class="progress-art" src="/static/illustrations/study-card.png" mode="aspectFit" aria-hidden="true" />
          <view class="progress-copy">
            <view class="progress-title">{{ highlight.title }}</view>
            <view class="progress-tip">{{ highlight.tip }}</view>
          </view>
        </view>
        <view v-else class="score" :style="{ '--accuracy': accuracy + '%' }"><text>{{ accuracy }}%</text></view>
        <view ref="resultHeading" class="heading" role="heading" aria-level="1" tabindex="-1" :aria-describedby="highlight ? 'practice-highlight' : undefined">答对 {{ correct }} / {{ total }}</view>
        <text v-if="recap && route.alreadyCompleted === '1'" class="muted balance" role="status">这组练习已提交，以下是先前保存的结果。</text>
        <text v-if="!recap" class="muted">这条旧链接只有分数。回到首页可查看当前档案的学习记录。</text>
        <text v-if="temporary" class="muted balance" role="status">练习已经提交。本机空间不足，刷新后可能无法回看这份详情。</text>
        <text v-if="highlight && !isAssessment && !result?.unitTest" class="muted">首次作答 · 正确率 {{ accuracy }}%</text>
        <view v-if="earned > 0" class="earn">+{{ earned }} 商城积分</view>
        <view v-if="result?.unitTest" class="muted">每个单元只记录一次测试成绩。错词可以反复练习，不会改写这次分数。</view>
      <text v-if="isAssessment" class="muted">这次小测的结果已记到家长周报。</text>
        <text v-if="isAssessment && independent !== null" class="muted balance">首答独立答对 {{ independent }} 词</text>
      <text v-if="result?.lateSyncPending" class="muted balance">其中 {{ result.lateSyncPending }} 词在截止后收到。设备显示按时完成，时间待核实，暂不计入按时成绩。</text>
      <text v-if="isAssessment && outside && (result?.outsideWindow || 0) > (result?.lateSyncPending || 0)" class="muted balance">另有 {{ (result?.outsideWindow || 0) - (result?.lateSyncPending || 0) }} 词在截止后提交，周报单独记录。</text>
      <text v-if="result?.changedWords" class="muted balance">词库有更新，{{ result.changedWords }} 题按原题核对，不改变新词进度。</text>
      <text v-if="result?.reducedRewards" class="muted balance">{{ repeatedReviewNote }}</text>
      <view v-if="result?.coverage" class="unit-coverage">
        <text>单元覆盖 {{ result.coverage.tested + result.coverage.extra }} / {{ result.coverage.total }} 词</text>
        <text class="muted">正式测试 {{ result.coverage.tested }} 词，另外已练 {{ result.coverage.extra }} 词。补练不改原成绩。</text>
        <button v-if="result.coverage.remaining" class="btn btn-line" @click="practiceUntested">补练未测词 · 还剩 {{ result.coverage.remaining }} 词</button>
      </view>
        <text v-if="firstAnswerText(first)" class="muted balance">{{ firstAnswerText(first) }}</text>
        <text v-if="recap?.correctionCounts?.choice" class="muted balance">再试时从选项里认对 {{ recap.correctionCounts.choice }} 词</text>
        <text v-if="recap?.correctionCounts?.hint" class="muted balance">再试时借提示改对 {{ recap.correctionCounts.hint }} 词</text>
        <text v-if="recap?.correctionCounts?.reading" class="muted balance">再试时改看提示答对 {{ recap.correctionCounts.reading }} 词</text>
        <view v-if="result?.priorSubmission" role="status" class="muted">另一页已交过不同答案，当前显示第一次交卷的成绩，没有重复结算。</view>
        <view v-if="result?.submittedDay" class="muted">跨日补交 · 计入原练习日 {{result.day}}，于 {{result.submittedDay}} 同步。</view>
        <view v-if="result?.archivedScore" class="muted">词表有过调整。成绩保留交卷时的题目，覆盖进度按当前可学词计算。</view>
        <view v-if="result?.activeSeconds && result.activeSeconds>0" class="muted">本次有效练习约 {{Math.ceil(result.activeSeconds/60)}} 分钟，按前台操作估算。</view>
        <text v-if="uncredited" class="muted balance">其中 {{ uncredited }} 题已保存为巩固练习。</text>
        <text v-if="breakdown" class="muted balance">{{ breakdown }}</text>
        <text v-if="nextReview" class="muted balance next-review">{{ nextReview }}。</text>
        <text v-if="earned > 0" class="muted balance">进屋时会同步同额小屋积分，两边可以分开使用。</text>
        <text v-if="balance >= 0" class="muted balance">本组结算后商城积分 {{ balance }}</text>
        <text v-if="completedActivity" class="muted balance">小屋任务已完成。</text>
        <button v-if="route.from === 'tasks' || route.from === 'partner'" class="btn btn-line action" @click="returnToTasks(route.from === 'tasks' ? 'tasks' : 'partner')">
          {{ route.from === 'tasks' ? '返回任务列表' : '返回今日任务' }}
        </button>
        <button class="btn action" @click="home">完成，回到首页</button>
      </view>

      <view v-if="recap?.wrongs.length" class="card">
        <view class="heading left">本组首答错词 {{ recap.wrongs.length }}</view>
        <view v-for="item in recap.wrongs" :key="item.wordId + item.exercise" class="wrong-row">
          <view class="wrong-main">
            <text class="spell">{{ item.spelling }}</text>
            <text class="muted">{{ item.meaning }}</text>
          </view>
          <text class="muted small">{{ result?.unitTest || isAssessment ? '独立拼写' : modeName(item.exercise) }} · {{ item.userAnswer && item.userAnswer !== '—' ? '第一次答了「' + item.userAnswer + '」' : '第一次没想起来' }}</text>
          <text v-if="reviewMistake(item)" class="fix-suggestion">{{ reviewMistake(item) }}</text>
          <template v-if="!item.unavailable"><button class="word-sound" v-if="item.audioUrl" :aria-label="'听发音 '+item.spelling" @click="pronounce(item)">听发音</button><button class="word-sound" v-if="item.audioUrl" :aria-label="'慢速听 '+item.spelling" @click="pronounce(item,true)">慢速听</button><button class="word-sound" :aria-pressed="selected.includes(item.wordId)" @click="toggle(item.wordId)">{{selected.includes(item.wordId)?"已选择":"选入复习"}}</button><text v-if="playing===item.wordId" role="status">{{hint}}</text></template><text v-else>词条已更新，保留原成绩，暂不重练。</text>
        </view>
        <text v-if="warning" role="status">{{warning}}</text><button class="btn btn-line" v-if="selected.length" @click="begin">只练选中 {{selected.length}} 词</button><button v-if="playable.length" class="btn btn-line" @click="retestWrong">{{ retest.label }}</button>
      </view>

      <button class="btn btn-line" @click="goPet">{{ completedActivity ? '回看小屋任务' : activity ? activityLabel(activity) : '去伙伴小屋' }}</button>
      <button v-if="recap" class="btn btn-line" @click="again">{{ action.label }}</button>
    </template>
  </view>
</template>

<script setup lang="ts">
import { useRevisit } from "../../utils/revisit"
import { repeatedReviewNote, validPracticeReceipt } from "../../utils/practice-recap"

import { returnToReview } from '../../utils/home-section';
import { useResultAction } from '../../utils/today-plan';
import { activityLabel, roomActivity, roomTaskCompleted, type RoomActivity } from '../../utils/room-lesson';
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import { readResultReceipt, resultOnlyOnPage } from '../../utils/practice-storage';
import { checkedFirstEvidence, firstAnswerText, practiceBreakdown, practiceHighlight, retestAction, reviewMistake, reviewPreviewText, type PracticeRecap } from '../../utils/practice-recap';
import { discardUnscopedWrongDetails } from '../../utils/sessionReport';
// #ifdef H5
import { takePracticeResultFocus } from '../../utils/practice-result-focus';
// #endif

import { returnToTasks } from '../../utils/task-origin';
const route = ref<Record<string, unknown>>({});
const resultHeading = ref<unknown>(null);
const recap = ref<PracticeRecap | null>(null);
const activity = computed(() => roomActivity(recap.value?.roomActivity));
const temporary = ref(false);
const completedActivity = ref<RoomActivity>();
const followUp = useResultAction()
const { action } = followUp
const {selected,warning,checking,playable,toggle,begin,retrieve,reset,pronounce,playing,hint,cancel}=useRevisit(()=>recap.value,id=>uni.redirectTo({url:'/pages/study/play?mode=review&selection='+encodeURIComponent(id)}))
onUnmounted(cancel)
function refreshReceipt(event?: Event) {
  const id = route.value.receipt;
  if(recap.value?.sessionId!==id)reset()
  recap.value = typeof id === 'string' ? readResultReceipt(id) : null;
  followUp.refresh(recap.value, event?.type === 'storage' && (event as StorageEvent).key?.startsWith('wq-practice-recap-v1:'))
  temporary.value = !!recap.value && resultOnlyOnPage(recap.value);
  completedActivity.value = activity.value && roomTaskCompleted(activity.value) ? activity.value : undefined;
}

onLoad(query => {
  route.value = query || {};
  discardUnscopedWrongDetails();
  refreshReceipt();
});
onShow(() => refreshReceipt());
// #ifdef H5
onMounted(async () => {
  window.addEventListener('storage', refreshReceipt);
  const receipt = typeof route.value.receipt === 'string' ? route.value.receipt : undefined;
  if (!takePracticeResultFocus(receipt)) return;
  await nextTick();
  const value = resultHeading.value as { $el?: unknown } | HTMLElement | null;
  const element = value instanceof HTMLElement ? value : value?.$el;
  if (element instanceof HTMLElement && element.isConnected) element.focus();
});
onUnmounted(() => window.removeEventListener('storage', refreshReceipt));
// #endif

const highlight = computed(() => practiceHighlight(recap.value, completedActivity.value));
const result = computed(() => recap.value?.result);
function count(name: string) {
  const raw=route.value[name]; if(raw==null || !/^\d+$/.test(String(raw)))return Number.NaN;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 0 ? value : Number.NaN;
}
const receiptRequested=computed(()=>!!route.value.receipt)
const linkIncomplete=computed(()=>!receiptRequested.value && ('total' in route.value || 'correct' in route.value))
const correct = computed(() => result.value?.correct ?? count('correct'));
const total = computed(() => result.value?.total ?? count('total'));
const valid = computed(() => (!('receipt' in route.value) || !!recap.value) && total.value > 0 && correct.value <= total.value);
const isReview = computed(() => result.value?.mode === 'review');
const retest = computed(() => retestAction(recap.value));
const isAssessment = computed(() => !!result.value?.assessment);
const assessmentDays = computed(() => result.value?.assessmentDays ?? 7);
const independent = computed(() => result.value?.independentCorrect ?? null);
const outside = computed(() => result.value?.outsideWindow ?? 0);
const uncredited = computed(() => result.value?.uncreditedAnswers ?? 0);
const earned = computed(() => result.value?.earnedPoints ?? 0);
const balance = computed(() => result.value?.balance ?? -1);
const breakdown = computed(() => practiceBreakdown(result.value));
const accuracy = computed(() => total.value > 0 ? Math.round((correct.value / total.value) * 100) : 0);
const nextReview = computed(() => reviewPreviewText(result.value?.nextReview));
const first = computed(() => checkedFirstEvidence(recap.value,correct.value));

function modeName(exercise: string) {
  const names: Record<string, string> = {
    read: '看词选义', listen: '听音选义', dictation: '单词听写', tiles: '听音拼词', spell: '选拼写', write: '看提示拼写', context: '情境拼写',
  };
  return names[exercise] || exercise;
}

function practiceUntested() {
  refreshReceipt();
  const part = result.value?.coverage;
  if (!part?.remaining || !recap.value) return;
  uni.redirectTo({ url: '/pages/study/play?mode=review&focus=unitExtra&unitId=' + encodeURIComponent(part.unitId) });
}

function again() {
  const target = followUp.destination();
  if (target === 'home') home();
  else if (target === 'unitReview') returnToReview();
  else uni.redirectTo({ url: '/pages/study/play?focus=today' + (target === 'dailyReview' ? '&mode=review' : '') });
}

function retestWrong() {
  refreshReceipt();
  if (recap.value?.wrongs.length) {
    uni.redirectTo({ url: '/pages/study/play?mode=review' + (retest.value.focus ? '&focus=' + retest.value.focus : '') + '&retestReceipt=' + encodeURIComponent(recap.value.sessionId) });
  }
}

function home() {
  uni.switchTab({ url: '/pages/home/index' });
}

function goPet() {
  if (activity.value) {
    const receipt = recap.value?.sessionId
    uni.navigateTo({ url: '/pages/room/index?activity=' + activity.value + (receipt ? '&returnReceipt=' + encodeURIComponent(receipt) : '') });
    return;
  }
  uni.switchTab({ url: '/pages/pet/index' });
}
</script>

<style scoped>
.fix-suggestion { display:block; margin-top:5px; font-size:15px; line-height:1.55; color:var(--wq-accent, #18684d); overflow-wrap:anywhere; }
.page {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.result {
  text-align: center;
  padding: 48rpx 32rpx;
  background: linear-gradient(180deg, #f4fbf7 0%, #ffffff 60%);
}

.result .heading:focus-visible { outline: 3px solid #176a51; outline-offset: 4px; }

.highlight {
  display: flex;
  align-items: center;
  text-align: left;
  background: linear-gradient(110deg, #fff4d8, #e9f8ed);
  border-radius: 30rpx;
  padding: 24rpx 26rpx 24rpx 0;
  margin: 20rpx 0;
}
.progress-art { width: 30%; height: 138rpx; flex-shrink: 0; mix-blend-mode: multiply; }
.progress-copy { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.progress-title { text-wrap: balance; font-size: 32rpx; line-height: 1.4; font-weight: 800; color: #135840; }
.progress-tip { margin-top: 8rpx; color: #465e51; font-size: 26rpx; line-height: 1.5; }
.wrong-row { overflow-wrap: anywhere; }

.score {
  margin: 16rpx 0;
  font-size: 96rpx;
  font-weight: 800;
  color: #2eb086;
}

.earn {
  margin-bottom: 12rpx;
  font-size: 40rpx;
  font-weight: 800;
  color: #c98500;
}

.heading {
  font-size: 34rpx;
  font-weight: 800;
  margin-bottom: 12rpx;
}

.heading.left {
  text-align: left;
}

.balance {
  display: block;
  margin-top: 8rpx;
}

.wrong-row {
  padding: 20rpx 0;
  border-bottom: 1px solid #e6eee9;
}

.wrong-main {
  display: flex;
  justify-content: space-between;
  gap: 16rpx;
  margin-bottom: 6rpx;
}

.spell {
  font-weight: 800;
}

.small {
  font-size: 22rpx;
}

.action {
  margin-top: 8rpx;
}

.btn {
  margin-top: 16rpx;
}

.muted {
  display: block;
}
.result {background:linear-gradient(155deg,#fffae9,white 32%,white 77%,#effbf6);border:1px solid #cbe6dc;}
.result .kicker {font-size:14px;display:inline-flex;padding:6px 14px;border-radius:24px;align-items:center;background:#e1f6ef;color:#0b6755;}
.score {width:clamp(110px,24vw,142px);height:clamp(110px,24vw,142px);border-radius:50%;background:#dbf3eb;
  background:conic-gradient(#087864, #39ae87 var(--accuracy), #e0eee9 var(--accuracy));position:relative;margin:18px auto;display:grid;place-items:center;
  color:#075e52;font-size:clamp(30px,7vw,41px);letter-spacing:-.04em;isolation:isolate;}
.score::before {content:"";position:absolute;inset:9px;background:white;z-index:-1;border-radius:50%;}
.highlight {border:1px solid #d6e8d4;}

.earn {color:#995408;background:#fff0cf;border-radius:18px;font-size:18px;display:inline-flex;padding:6px 13px;margin:8px auto;}
.result .action {margin-top:18px;}
.result .heading {font-size:clamp(21px,5.8vw,32px);}
.progress-tip {font-size:clamp(14px,3.5vw,17px);}
.result .muted {color:#445d63;}
.page {max-width:650px;}
.result .next-review {background:#ecf7f3;color:#075b4d;padding:8px;border-radius:12px;}
.unit-coverage{display:grid;gap:6px;margin:14px 0;padding:14px;border:1px solid #b0d7c9;border-radius:16px;color:#154e42;background:#f3fbf8;text-align:left}
.unit-coverage>*{margin:0;line-height:1.5}
.unit-coverage .btn{min-height:44px;margin:2px 0 0}
.word-sound{display:inline-flex;align-items:center;justify-content:center;min-height:44px;margin:5px 6px 2px 0;border:1px solid #b7dacf;background:#effaf6;border-radius:12px;color:#164941;font-size:14px;padding:6px 10px;cursor:pointer}.word-sound[aria-pressed=true]{background:#12634f;color:white}
</style>
