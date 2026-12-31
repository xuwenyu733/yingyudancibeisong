<script setup lang="ts">
import { onMounted, watch } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import type { CoursePack } from '../utils/course-packs';
import { rememberWordSelection, selectedPracticeChild } from '../utils/practice-storage';
import { useCourseShelf } from '../utils/course-shelf';

import type { TodayTask } from '../types/api';

const emit = defineEmits<{ (event: 'review'): void }>();
const props = defineProps<{ grade?: number; childId?: string; locked?: boolean; receipt?: string; plan?: TodayTask | null }>();
const { packs, covers, offers, challenges, beginChallenge, suggested, changing, prepared, ready, unfinished, checking, opening, message, messageFor, blockedByPreparation,failed, load, refresh, reset, prepare } = useCourseShelf(props);
onMounted(load);
onShow(() => { opening.value = false; void refresh(); });
watch(() => props.childId, reset);
watch(() => props.receipt, () => { void refresh(); });

function reviewThisCourse(pack:CoursePack) {
  const offer=offers.value[pack.id];
  if(props.locked || opening.value || changing.value || !offer?.blocked || !offer.knownIds.length ||
      !props.childId || props.childId!==selectedPracticeChild())return;
  let selection:string;
  try { selection=rememberWordSelection(offer.knownIds); }
  catch { failed(pack,'本课选词未能保存，请检查设备空间后重试。');return; }
  opening.value=true;
  const fail=()=>failed(pack,'暂时无法打开巩固练习，请再试一次。');
  uni.navigateTo({url:'/pages/study/play?mode=review&from=tasks&selection='+encodeURIComponent(selection),
    fail,complete:()=>{opening.value=false}});
}
function start(pack: CoursePack) {
  if (props.locked || opening.value || blockedByPreparation(pack) || offers.value[pack.id]?.blocked || props.childId !== selectedPracticeChild()) return;
  opening.value = true;
  uni.navigateTo({
    url: '/pages/study/play?from=tasks&course=' + pack.id + '&unitId=' + encodeURIComponent(pack.unitId),
    fail:()=>failed(pack,'暂时无法打开本课，请稍后重试。'),
    complete: () => { opening.value = false; },
  });
}
function goReview() { emit('review'); }
function openChallenge(pack: CoursePack) {
  if (props.locked || !beginChallenge(pack)) return;
  uni.navigateTo({
    url: '/pages/room/index?from=tasks',
    fail: () => { message.value = '小屋暂时没有打开，请再试一次。'; },
    complete: () => { opening.value = false; },
  });
}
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
      <button class="course-intro" :disabled="locked || opening || blockedByPreparation(pack) || offers[pack.id]?.blocked" @click="start(pack)">
        <view class="course-cover" aria-hidden="true"><image :src="covers[pack.id]?.src" :style="covers[pack.id]?.style" mode="scaleToFill" /></view>
        <view class="course-copy"><text class="course-name">{{ pack.title }}</text><text class="muted">{{ pack.description }}</text><text class="muted course-size">{{ offers[pack.id]?.progress || (pack.words.length + ' 个词') }}{{ pack.sample ? ' · 短练习' : '' }}</text></view>
      </button>
      <text v-if="offers[pack.id]" class="muted offer" role="status">{{ offers[pack.id]?.label }}</text>
        <text v-else-if="ready.includes(pack.id)" class="pack-ready">可离线学习 · 答案联网后补交</text>
      <text v-else-if="prepared.includes(pack.id)" class="muted" role="status">{{ checking ? '正在检查离线课…' : '进度已保存，联网后可以补齐音频和图片。' }}</text>
      <view v-if="offers[pack.id]?.blocked" class="course-actions">
        <button class="btn course-review" v-if="offers[pack.id]?.known" :disabled="locked || opening || !!changing" @click="reviewThisCourse(pack)">只练本课已学的 {{ offers[pack.id]?.known }} 个词</button>
        <button class="btn btn-line" @click="goReview" :disabled="locked || opening || !!changing">回顾学过的词（不限本课）</button>
      </view>
      <view v-else class="course-actions">
        <button class="btn" :disabled="locked || opening || blockedByPreparation(pack)" @click="start(pack)">{{ unfinished.includes(pack.id) ? '继续本课' : ready.includes(pack.id) ? '进入离线课' : prepared.includes(pack.id) ? '继续本课' : offers[pack.id]?.action || '开始本课' }}</button>
        <button v-if="!ready.includes(pack.id) && !(checking && prepared.includes(pack.id))" class="btn btn-line" :disabled="locked || opening || !!changing" @click="prepare(pack)">{{ changing === pack.id ? '正在准备…' : prepared.includes(pack.id) ? '补齐音频和图片' : '准备离线课' }}</button>
      </view>
      <text v-if="message && messageFor===pack.id" class="muted" role="status">{{pack.title}} · {{message}}</text>
      <view v-if="challenges[pack.id]" class="course-room-action">
        <text class="challenge-state">{{ challenges[pack.id]?.done ? '小屋任务已完成' : '把学过的词用起来' }}</text>
        <button class="course-challenge" :disabled="locked || opening || !!changing" @click="openChallenge(pack)">{{ challenges[pack.id]?.label }}</button>
      </view>
    </view>
    <text v-if="message && !messageFor" class="muted" role="status">{{ message }}</text>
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
.course-actions .btn {font-size:14px;margin:0;padding:8px;flex:1 1 166px;line-height:1.45;white-space:normal}
.course-row .course-intro[disabled] {background:transparent;opacity:1;color:#18364b}
.course-row .course-intro[disabled] .course-name {color:#18364b}
.course-row .course-intro[disabled] .course-copy .muted {color:#415f65}
@media(max-width:360px){.course-row .course-actions .btn{flex-basis:100%;font-size:15px;}}
.course-packs .offer { display:block; color:#386658; margin-top:5px; line-height:1.5; }
.course-cover { display:block; position:relative; overflow:hidden; flex:none; background:#f8f4df; width:clamp(64px,16vw,92px);height:clamp(64px,16vw,92px);border-radius:16px; }
.course-cover image { display:block; position:absolute; top:0; left:0; width:100%; height:100%; max-width:none; object-fit:cover; }
.course-room-action { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; width:100%; gap:6px 10px;
  padding:7px 8px 7px 14px; box-sizing:border-box; border-radius:17px; background:#eaf6ed; color:#21594d; }
.challenge-state { font-size:14px; font-weight:650; }
.course-challenge { flex:0 1 auto; margin:0; max-width:100%; min-height:44px; padding:9px 14px; border:1px solid #c8e4d8; border-radius:13px;
  background:#fff; color:#075f4c; font:inherit; font-weight:750; line-height:1.45; cursor:pointer; white-space:normal; }
.course-challenge::after {border:0;}
.course-challenge:is(:hover,:active) {background:#fffcf1;box-shadow:0 3px 10px #165e4210;}
@media(max-width:355px) { .course-challenge {flex:1 1 100%;} .course-room-action {padding:9px;} }
</style>
