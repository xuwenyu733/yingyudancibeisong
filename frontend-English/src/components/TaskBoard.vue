<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { checkInMessage } from '../utils/learning-copy';
import { taskAction, taskGuidance, useHouseTasks } from '../utils/use-house-tasks';
import CoursePacks from './CoursePacks.vue';

const props = defineProps<{ full?: boolean }>();
const emit=defineEmits<{balanceChange:[balance:number]}>();
const router = useRouter();
function createProfile(){void router.push('/child')}
const origin = props.full ? 'tasks' : 'partner';
const { missions, stale, needsProfile, plan, planUnavailable, offerFirstLesson, childId, missionLoading, missionError, notice, pending, busy,
  loadMissions, checkWallet, dismiss, watchBrowser, doCheckIn, claim, jump } = useHouseTasks(!!props.full,
  target => router.push({ path: '/study', query: { ...target, from: origin } }),
  (amount, _earned, changed) => { if(changed)emit('balanceChange',amount); },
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
  <div class="house-board">
    <div v-if="needsProfile" class="card">请先为孩子建好学习档案。<button class="btn" @click="createProfile">创建学习档案</button></div>
    <div v-if="stale" class="board-message" role="status">任务未能刷新，当前为上次进度。<button class="btn" :disabled="busy" @click="loadMissions">刷新进度</button></div>
    <div v-if="full && planUnavailable" class="board-message" role="status">
      暂时无法更新课包，已准备好的离线课可以继续学。
      <button class="btn line" :disabled="busy" @click="loadMissions">重新加载课包</button>
    </div>
    <CoursePacks v-if="full" :locked="!!pending" :child-id="childId" :grade="plan?.child?.grade" :plan="plan" @review="jump()" />
    <div class="card checkin-card">
      <div class="task checkin-row">
        <div class="task-main">
          <span class="task-title">每日签到</span>
          <span class="task-copy">{{ missions ? checkInMessage(missions.checkIn) : missionLoading ? '正在查询签到进度…' : '签到进度暂时不可用' }}</span>
        </div>
        <button type="button" class="btn mini" :disabled="busy || !missions || missions.checkIn.done" @click="doCheckIn">
          {{ pending === 'check' ? '签到中…' : missionLoading ? '读取中…' : missions?.checkIn.done ? '已签到' : '签到' }}
        </button>
      </div>
    </div>
    <div class="card daily-board">
      <div class="board-top">
        <h2 class="board-title">今日任务</h2>
        <span v-if="missions" class="balance">{{ missions.balance }} 商城积分</span>
      </div>
      <span v-if="missions?.tasks.length" class="task-copy">点任务开始练习，完成后回来领积分。</span>
      <div v-if="missionLoading" class="task-copy" role="status">正在加载任务…</div>
      <div v-else-if="missionError" role="status" class="task-copy">
        暂时没能加载签到和任务，请检查网络后重试。
        <button type="button" class="btn line" @click="loadMissions">重新加载任务</button>
      </div>
      <div v-else-if="missions && !missions.tasks.length" class="task-copy">今天没有其他任务，去小屋看看伙伴吧。</div>
      <div v-if="notice" class="board-message" role="status" aria-live="polite">
        {{ notice }}
        <button v-if="offerFirstLesson" class="btn" :disabled="busy" @click="jump(undefined, true)">先学一组新词</button>
      </div>
      <div v-for="task in missions?.tasks || []" :key="task.id" class="task task-row" :data-mission="task.key">
        <button type="button" class="task-link" :disabled="busy" @click="task.claimable ? claim(task) : jump(task)">
          <span class="task-main">
            <span class="task-title">{{ task.title }}</span>
            <span class="task-copy">{{ task.desc }}</span>
            <span class="task-progress">{{ task.progress }} / {{ task.target }} 次</span>
            <span class="task-guidance" v-if="taskGuidance(task)">{{ taskGuidance(task) }}</span>
            <span class="task-meter" aria-hidden="true">
              <span class="task-fill" :style="{ width: Math.min(100, task.progress / Math.max(1, task.target) * 100) + '%' }" />
            </span>
          </span>
          <span v-if="!task.claimable" class="task-cta" :class="{ earned: task.claimed }">
            <span>{{ pending === 'start:' + task.id ? '打开中…' : taskAction(task) + ' ›' }}</span>
            <span v-if="task.claimed || !taskGuidance(task)" class="reward">{{ task.claimed ? '已领取' : '+' + task.reward + ' 分' }}</span>
          </span>
          <span v-else class="task-cta claim-task">{{ pending === 'claim:' + task.id ? '领取中…' : '领 ' + task.reward + ' 分' }}</span>
        </button>
      </div>
    </div>
  </div>
</template>
<style scoped src="../../../packages/design-system/house-tasks.css"></style>
