<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue';
import { usePlayerStore } from '../stores/player';
import { checkInMessage } from '../utils/learning-copy';
import { taskAction, taskGuidance, useHouseTasks } from '../utils/use-house-tasks';
import CoursePacks from './CoursePacks.vue';

const props = defineProps<{ full?: boolean }>();
const emit=defineEmits<{balanceChange:[balance:number]}>();
const player = usePlayerStore();
function createProfile(){uni.navigateTo({url:'/pages/child/create'})}
const origin = props.full ? 'tasks' : 'partner';
const { missions, stale, needsProfile, plan, planUnavailable, offerFirstLesson, childId, missionLoading, missionError, notice, pending, busy,
  loadMissions, checkWallet, dismiss, watchBrowser, doCheckIn, claim, jump } = useHouseTasks(!!props.full,
  target => new Promise<void>((resolve, reject) => {
    const query = Object.entries({ ...target, from: origin })
      .map(([key, value]) => key + '=' + encodeURIComponent(value)).join('&');
    uni.navigateTo({ url: '/pages/study/play?' + query, success: () => resolve(),
      fail: () => reject(new Error('暂时没能打开练习，请再试一次。')) });
  }),
  (amount, earned, changed) => {
    player.setBalance(amount, earned);
    if(changed)emit('balanceChange',amount);
  },
  () => player.hydrate(),
);
let stopWatching: (() => void) | undefined;
onMounted(() => {
  void loadMissions();
  // #ifdef H5
  stopWatching = watchBrowser();
  // #endif
});
onUnmounted(() => {
  dismiss();
  stopWatching?.();
});
defineExpose({ reload: loadMissions, checkWallet, dismiss });
</script>

<template>
  <view class="house-board">
    <view v-if="needsProfile" class="card">请先为孩子建好学习档案。<button class="btn" @click="createProfile">创建学习档案</button></view>
    <view v-if="stale" class="board-message" role="status">任务未能刷新，当前为上次进度。<button class="btn" :disabled="busy" @click="loadMissions">刷新进度</button></view>
    <view v-if="full && planUnavailable" class="board-message" role="status">
      暂时无法更新课包，已准备好的离线课可以继续学。
      <button class="btn btn-line" :disabled="busy" @click="loadMissions">重新加载课包</button>
    </view>
    <CoursePacks v-if="full" :locked="!!pending" :child-id="childId" :grade="plan?.child?.grade" :plan="plan" @review="jump()" />
    <view class="card checkin-card">
      <view class="task checkin-row">
        <view class="task-main">
          <text class="task-title">每日签到</text>
          <text class="task-copy">{{ missions ? checkInMessage(missions.checkIn) : missionLoading ? '正在查询签到进度…' : '签到进度暂时不可用' }}</text>
        </view>
        <button class="btn mini" :disabled="busy || !missions || missions.checkIn.done" @click="doCheckIn">
          {{ pending === 'check' ? '签到中…' : missionLoading ? '读取中…' : missions?.checkIn.done ? '已签到' : '签到' }}
        </button>
      </view>
    </view>
    <view class="card daily-board">
      <view class="board-top">
        <text class="board-title">今日任务</text>
        <text v-if="missions" class="balance">{{ missions.balance }} 商城积分</text>
      </view>
      <text v-if="missions?.tasks.length" class="task-copy">点任务开始练习，完成后回来领积分。</text>
      <view v-if="missionLoading" class="task-copy" role="status">正在加载任务…</view>
      <view v-else-if="missionError" role="status" class="task-copy">
        暂时没能加载签到和任务，请检查网络后重试。
        <button class="btn btn-line" @click="loadMissions">重新加载任务</button>
      </view>
      <view v-else-if="missions && !missions.tasks.length" class="task-copy">今天没有其他任务，去小屋看看伙伴吧。</view>
      <view v-if="notice" class="board-message" role="status" aria-live="polite">
        {{ notice }}
        <button v-if="offerFirstLesson" class="btn" :disabled="busy" @click="jump(undefined, true)">先学一组新词</button>
      </view>
      <view v-for="task in missions?.tasks || []" :key="task.id" class="task task-row" :data-mission="task.key">
        <button class="task-link" :disabled="busy" @click="task.claimable ? claim(task) : jump(task)">
          <text class="task-main">
            <text class="task-title">{{ task.title }}</text>
            <text class="task-copy">{{ task.desc }}</text>
            <text class="task-progress">{{ task.progress }} / {{ task.target }} 次</text>
            <text class="task-guidance" v-if="taskGuidance(task)">{{ taskGuidance(task) }}</text>
            <text class="task-meter" aria-hidden="true">
              <text class="task-fill" :style="{ width: Math.min(100, task.progress / Math.max(1, task.target) * 100) + '%' }" />
            </text>
          </text>
          <view v-if="!task.claimable" class="task-cta" :class="{ earned: task.claimed }">
            <text>{{ pending === 'start:' + task.id ? '打开中…' : taskAction(task) + ' ›' }}</text>
            <text v-if="task.claimed || !taskGuidance(task)" class="reward">{{ task.claimed ? '已领取' : '+' + task.reward + ' 分' }}</text>
          </view>
          <text v-else class="task-cta claim-task">{{ pending === 'claim:' + task.id ? '领取中…' : '领 ' + task.reward + ' 分' }}</text>
        </button>
      </view>
    </view>
  </view>
</template>
<style scoped src="../../../packages/design-system/house-tasks.css"></style>
