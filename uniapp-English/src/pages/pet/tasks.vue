<template>
  <view class="page task-page">
    <view class="task-head">
      <button class="btn btn-line" @click="back">‹ 返回</button>
      <text class="heading" role="heading" aria-level="1">任务列表</text>
    </view>
    <TaskBoard ref="board" full />
  </view>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { onHide, onShow } from '@dcloudio/uni-app';
import TaskBoard from '../../components/TaskBoard.vue';
import { ensureLogin } from '../../utils/auth';

const board = ref<InstanceType<typeof TaskBoard> | null>(null);
onHide(() => board.value?.dismiss());
onShow(() => {
  if (ensureLogin()) void board.value?.reload();
});
function back() {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/pet/index' }) });
}
</script>

<style scoped>
.task-head { display: flex; gap: 16px; align-items: center; }
.task-head .heading { font-size: 24px; margin: 0; }
.task-head .btn { margin: 0; width: auto; min-height: 44px; font-size: 16px; padding: 6px 14px; }
</style>
