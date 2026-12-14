<script setup lang="ts">
import { onMounted, watch } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import { coverForCourse, type CoursePack } from '../utils/course-packs';
import { selectedPracticeChild } from '../utils/practice-storage';
import { useCourseShelf } from '../utils/course-shelf';

import type { TodayTask } from '../types/api';

const emit = defineEmits<{ (event: 'review'): void }>();
const props = defineProps<{ grade?: number; childId?: string; locked?: boolean; receipt?: string; plan?: TodayTask | null }>();
const { packs, offers, suggested, changing, prepared, ready, unfinished, checking, opening, message, load, refresh, reset, prepare } = useCourseShelf(props);
onMounted(load);
onShow(() => { opening.value = false; void refresh(); });
watch(() => props.childId, reset);
watch(() => props.receipt, () => { void refresh(); });

function start(pack: CoursePack) {
  if (props.locked || opening.value || changing.value || offers.value[pack.id]?.blocked || props.childId !== selectedPracticeChild()) return;
  opening.value = true;
  uni.navigateTo({
    url: '/pages/study/play?from=tasks&course=' + pack.id + '&unitId=' + encodeURIComponent(pack.unitId),
    complete: () => { opening.value = false; },
  });
}
function goReview() { emit('review'); }
function startSuggestion() {
  const pack = suggested.value;
  if (pack) start(pack);
}
defineExpose({ suggested, startSuggestion });
</script>

<template>
  <view v-if="packs.length" class="card course-packs">
    <text class="course-title">主题课包</text>
    <view v-for="pack in packs" :key="pack.id" class="course-row" :data-course-id="pack.id">
      <button class="course-intro" :disabled="locked || opening || !!changing" @click="offers[pack.id]?.blocked ? goReview() : start(pack)">
        <image class="course-cover" :src="coverForCourse(pack)" mode="aspectFill" aria-hidden="true" />
        <view class="course-copy"><text class="course-name">{{ pack.title }}</text><text class="muted">{{ pack.description }}</text><text class="muted course-size">{{ pack.words.length }} 个词{{ pack.sample ? ' · 短练习' : '' }}</text></view>
      </button>
      <text v-if="offers[pack.id]" class="muted offer" role="status">{{ offers[pack.id]?.label }}</text>
        <text v-else-if="ready.includes(pack.id)" class="pack-ready">可离线学习 · 答案联网后补交</text>
      <text v-else-if="prepared.includes(pack.id)" class="muted" role="status">{{ checking ? '正在检查离线课…' : '进度已保存，联网后可以补齐音频和图片。' }}</text>
      <view v-if="offers[pack.id]?.blocked" class="course-actions">
        <button class="btn btn-line" @click="goReview" :disabled="locked || opening || !!changing">回顾学过的词</button>
      </view>
      <view v-else class="course-actions">
        <button class="btn" :disabled="locked || opening || !!changing" @click="start(pack)">{{ unfinished.includes(pack.id) ? '继续本课' : ready.includes(pack.id) ? '进入离线课' : prepared.includes(pack.id) ? '继续本课' : '开始本课' }}</button>
        <button v-if="!ready.includes(pack.id) && !(checking && prepared.includes(pack.id))" class="btn btn-line" :disabled="locked || opening || !!changing" @click="prepare(pack)">{{ changing === pack.id ? '正在准备…' : prepared.includes(pack.id) ? '补齐音频和图片' : '准备离线课' }}</button>
      </view>
    </view>
    <text v-if="message" class="muted" role="status">{{ message }}</text>
  </view>
</template>

<style scoped>
.course-packs { display: grid; gap: 14rpx; }
.course-title { font-weight: 800; }
.course-row { display: grid; gap: 8rpx; }
.course-intro::after {border:0;}
.course-intro { background:transparent; color:inherit; margin:0; padding:0; width:100%; border:0; text-align:left; line-height:1.4; display:flex; align-items: center; gap: 14rpx; }
.course-cover { width: 100rpx; height: 90rpx; flex: none; border-radius: 12rpx; }
.course-copy { display: grid; gap: 5rpx; }
.course-name { font-weight: 700; }
.course-actions { display: flex; gap: 10rpx; flex-wrap: wrap; margin-top: 8rpx; }
.course-actions button { flex: 1 0 190rpx; min-height: 44px; }
.pack-ready { color: #287052; font-weight: 600; }
.course-packs {gap:12px;}
.course-title {font-size:17px;color:var(--wq-ink);}
.course-row {gap:6px;}
.course-row + .course-row {border-top:1px solid #dcece5;padding-top:14px;}
.course-cover {width:64px;height:64px;border-radius:14px;}
.course-copy {min-width:0;gap:4px;}
.course-name {font-size:16px;line-height:1.4;color:var(--wq-ink);}
.course-copy .muted {font-size:13px;line-height:1.55;}
.course-copy .course-size {font-weight:600; color:#316758;}
.course-actions {gap:8px;}
.course-actions .btn {font-size:14px;margin:0;padding:7px 6px;flex:1 1 112px;}
.course-packs .offer { display:block; color:#386658; margin-top:5px; line-height:1.5; }
</style>
