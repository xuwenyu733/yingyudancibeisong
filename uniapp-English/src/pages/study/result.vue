<template>
  <view class="page">
    <view v-if="!valid" class="card result">
      <view ref="resultHeading" class="heading" role="heading" aria-level="1" tabindex="-1">还没有练习结果</view>
      <text class="muted">完成一组练习后，就可以在这里查看表现。</text>
      <button class="btn" @click="home">回到今日冒险</button>
    </view>
    <template v-else>
      <view class="card result">
        <text class="kicker">{{ isAssessment ? assessmentDays + ' 天记忆小测完成' : isReview ? '复习完成' : '本关完成' }}</text>
        <view class="score">{{ accuracy }}%</view>
        <view ref="resultHeading" class="heading" role="heading" aria-level="1" tabindex="-1">答对 {{ correct }} / {{ total }}</view>
        <text v-if="recap && route.alreadyCompleted === '1'" class="muted balance" role="status">这组练习已提交，以下是先前保存的结果。</text>
        <text v-if="!isAssessment" class="muted">这是本组首答成绩。</text>
        <view v-if="earned > 0" class="earn">+{{ earned }} 积分</view>
        <text v-if="isAssessment" class="muted">这次小测的结果已记到家长周报。</text>
        <text v-if="isAssessment && independent !== null" class="muted balance">首答独立答对 {{ independent }} 词</text>
        <text v-if="isAssessment && outside" class="muted balance">其中 {{ outside }} 词在测验窗口结束后答完，周报单独记录。</text>
        <text v-if="first" class="muted balance">首答独立答对 {{ first.independent }} 词<text v-if="first.choice"> · 选择辨认 {{ first.choice }} 词</text><text v-if="first.hinted"> · 借提示答对 {{ first.hinted }} 词</text><text v-if="first.reading"> · 看词补答对 {{ first.reading }} 词</text></text>
        <text v-if="recap?.evidenceVersion === 2 && recap.corrected.length" class="muted balance">再试时自己改对 {{ recap.corrected.length }} 词 · {{ recap.corrected.slice(0, 3).join('、') }}</text>
        <text v-if="recap?.correctionCounts?.choice" class="muted balance">再试时从选项里认对 {{ recap.correctionCounts.choice }} 词</text>
        <text v-if="recap?.correctionCounts?.hint" class="muted balance">再试时借提示改对 {{ recap.correctionCounts.hint }} 词</text>
        <text v-if="recap?.correctionCounts?.reading" class="muted balance">再试时看词补答对 {{ recap.correctionCounts.reading }} 词</text>
        <text v-if="uncredited" class="muted balance">其中 {{ uncredited }} 题已保存为巩固练习。</text>
        <text v-if="!isAssessment" class="muted balance">新学 {{ learned }} 词 · 复习 {{ reviewed }} 词 · 待巩固 {{ retryWords }} 词</text>
        <text v-if="nextReview" class="muted balance">{{ nextReview }}。</text>
        <text v-if="earned > 0" class="muted balance">积分可在伙伴小屋兑换家具。</text>
        <text v-if="balance >= 0" class="muted balance">{{ route.alreadyCompleted === '1' ? '本组结算后积分' : '当前积分' }} {{ balance }}</text>
        <text v-if="completedActivity" class="muted balance">小屋任务已完成。</text>
        <button class="btn action" @click="home">完成，回到首页</button>
      </view>

      <view v-if="recap?.wrongs.length" class="card">
        <view class="heading left">本组首答错词 {{ recap.wrongs.length }}</view>
        <view v-for="item in recap.wrongs" :key="item.wordId + item.exercise" class="wrong-row">
          <view class="wrong-main">
            <text class="spell">{{ item.spelling }}</text>
            <text class="muted">{{ item.meaning }}</text>
          </view>
          <text class="muted small">{{ modeName(item.exercise) }} · 你的首答：{{ item.userAnswer || '（空）' }}</text>
        </view>
        <button class="btn btn-line" @click="retestWrong">重测这些错词</button>
      </view>

      <button class="btn btn-line" @click="goPet">{{ completedActivity ? '回看小屋任务' : activity ? activityLabel(activity) : '去伙伴小屋' }}</button>
      <button class="btn btn-line" @click="again">{{ isReview ? '再复习一次' : '再闯一关' }}</button>
    </template>
  </view>
</template>

<script setup lang="ts">
import { activityLabel, roomActivity, roomTaskCompleted, type RoomActivity } from '../../utils/room-lesson';
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import { readPracticeRecap } from '../../utils/practice-storage';
import { checkedFirstEvidence, reviewPreviewText, type PracticeRecap } from '../../utils/practice-recap';
import { discardUnscopedWrongDetails } from '../../utils/sessionReport';
// #ifdef H5
import { takePracticeResultFocus } from '../../utils/practice-result-focus';
// #endif

const route = ref<Record<string, unknown>>({});
const resultHeading = ref<unknown>(null);
const recap = ref<PracticeRecap | null>(null);
const activity = computed(() => roomActivity(recap.value?.roomActivity) ?? roomActivity(route.value.activity));
const completedActivity = ref<RoomActivity>();
function refreshReceipt() {
  const id = route.value.receipt;
  recap.value = typeof id === 'string' ? readPracticeRecap(id) : null;
  completedActivity.value = activity.value && roomTaskCompleted(activity.value) ? activity.value : undefined;
}

onLoad(query => {
  route.value = query || {};
  discardUnscopedWrongDetails();
  refreshReceipt();
});
onShow(refreshReceipt);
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

const result = computed(() => recap.value?.result);
function count(name: string) {
  const value = Number(route.value[name] ?? 0);
  return Number.isInteger(value) && value >= 0 ? value : 0;
}
const correct = computed(() => result.value?.correct ?? count('correct'));
const total = computed(() => result.value?.total ?? count('total'));
const valid = computed(() => (!('receipt' in route.value) || !!recap.value) && total.value > 0 && correct.value <= total.value);
const isReview = computed(() => (result.value?.mode ?? route.value.mode) === 'review');
const isAssessment = computed(() => result.value?.assessment ?? (route.value.assessment === '1'));
const assessmentDays = computed(() => result.value?.assessmentDays ?? (route.value.days === '30' ? 30 : 7));
const independent = computed(() => result.value?.independentCorrect ??
  (route.value.independent === '' || route.value.independent == null ? null : count('independent')));
const outside = computed(() => result.value?.outsideWindow ?? count('outside'));
const uncredited = computed(() => result.value?.uncreditedAnswers ?? count('uncredited'));
const earned = computed(() => result.value?.earnedPoints ?? count('earned'));
const balance = computed(() => result.value?.balance ??
  (route.value.balance === '' || route.value.balance == null ? -1 : count('balance')));
const learned = computed(() => result.value?.learned ?? count('learned'));
const reviewed = computed(() => result.value?.reviewed ?? count('reviewed'));
const retryWords = computed(() => result.value?.retryWords ?? count('retryWords'));
const accuracy = computed(() => total.value > 0 ? Math.round((correct.value / total.value) * 100) : 0);
const nextReview = computed(() => reviewPreviewText(result.value?.nextReview));
const first = computed(() => checkedFirstEvidence(recap.value,correct.value));

function modeName(exercise: string) {
  const names: Record<string, string> = {
    read: '看词选义', listen: '听音选义', spell: '选拼写', write: '听写', context: '情境拼写',
  };
  return names[exercise] || exercise;
}

function again() {
  const unitId = typeof route.value.unitId === 'string' ? route.value.unitId : '';
  const url = isReview.value ? '/pages/study/play?mode=review&unitId=' + encodeURIComponent(unitId) : '/pages/study/play';
  uni.redirectTo({ url });
}

function retestWrong() {
  refreshReceipt();
  if (recap.value?.wrongs.length) {
    uni.redirectTo({ url: '/pages/study/play?mode=review&retestReceipt=' + encodeURIComponent(recap.value.sessionId) });
  }
}

function home() {
  uni.switchTab({ url: '/pages/home/index' });
}

function goPet() {
  if (activity.value) {
    uni.navigateTo({ url: '/pages/room/index?activity=' + activity.value });
    return;
  }
  uni.switchTab({ url: '/pages/pet/index' });
}
</script>

<style scoped>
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
</style>
