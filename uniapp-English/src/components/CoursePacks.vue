<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import { courseMatchesGrade, coverForCourse, isCourseMediaReady, loadCourseCatalog, prepareCourse, type CoursePack } from '../utils/course-packs';
import { readPreparedLesson, readPractice, selectedPracticeChild } from '../utils/practice-storage';
import { courseTrackSuffix } from '../utils/course-samples';

const props = defineProps<{ grade?: number; childId?: string; receipt?: string }>();
const all = ref<CoursePack[]>([]);
const changing = ref<CoursePack['id']>();
const prepared = ref<string[]>([]);
const ready = ref<string[]>([]);
const unfinished = ref<string[]>([]);
const checking = ref(false);
const opening = ref(false);
const message = ref('');
let refreshVersion = 0;
let preparationVersion = 0;
const packs = computed(() => all.value.filter(pack => courseMatchesGrade(pack.id, props.grade) || prepared.value.includes(pack.id)));
async function refresh() {
  const version = ++refreshVersion;
  unfinished.value = all.value.filter(pack => {
    const draft = readPractice('normal|' + pack.unitId + '||' + courseTrackSuffix(pack.id));
    return draft && (draft.picked || draft.answers.length || draft.typed?.trim());
  }).map(pack => pack.id);
  const receipts = all.value.flatMap(pack => {
    const receipt = readPreparedLesson(pack.id);
    return receipt ? [{pack,receipt}] : [];
  });
  prepared.value = receipts.map(({pack}) => pack.id);
  ready.value = [];
  checking.value = !!receipts.length;
  const checked = await Promise.all(receipts.map(async ({pack,receipt}) => await isCourseMediaReady(pack,receipt) ? pack.id : ''));
  if (version !== refreshVersion) return;
  ready.value = checked.filter(Boolean);
  checking.value = false;
}
onMounted(async () => { try { all.value = await loadCourseCatalog(); await refresh(); } catch { /* Daily study remains available. */ } });
onShow(() => { opening.value = false; void refresh(); });
watch(() => props.childId, () => {
  preparationVersion++;
  changing.value = undefined;
  message.value = '';
  void refresh();
});
watch(() => props.receipt, () => { void refresh(); });

async function prepare(pack: CoursePack) {
  if (changing.value || opening.value || props.childId !== selectedPracticeChild()) return;
  const version = ++preparationVersion;
  changing.value = pack.id;
  message.value = '';
  try {
    await prepareCourse(pack);
    if (version === preparationVersion) message.value = '这节课已存好，可以断网学习。';
  } catch (error) {
    if (version === preparationVersion) message.value = error instanceof Error ? error.message : '暂时无法准备课包';
  } finally {
    if (version === preparationVersion) {
      changing.value = undefined;
      void refresh();
    }
  }
}

function start(pack: CoursePack) {
  if (opening.value || changing.value || props.childId !== selectedPracticeChild()) return;
  opening.value = true;
  uni.navigateTo({
    url: '/pages/study/play?course=' + pack.id + '&unitId=' + encodeURIComponent(pack.unitId),
    complete: () => { opening.value = false; },
  });
}
</script>

<template>
  <view v-if="packs.length" class="card course-packs">
    <text class="course-title">主题课包</text>
    <view v-for="pack in packs" :key="pack.id" class="course-row" :data-course-id="pack.id">
      <view class="course-intro">
        <image class="course-cover" :src="coverForCourse(pack)" mode="aspectFill" aria-hidden="true" />
        <view class="course-copy"><text class="course-name">{{ pack.title }}</text><text class="muted">{{ pack.description }}</text><text v-if="pack.sample" class="muted">{{ pack.words.length }} 词 · 学段样板</text></view>
      </view>
      <text v-if="ready.includes(pack.id)" class="pack-ready">可离线学习 · 答案联网后补交</text>
      <text v-else-if="prepared.includes(pack.id)" class="muted" role="status">{{ checking ? '正在检查离线媒体…' : '练习进度已保留，联网后可补下载音频和图片。' }}</text>
      <view class="course-actions">
        <button class="btn" :disabled="opening || !!changing" @click="start(pack)">{{ unfinished.includes(pack.id) ? '继续本课' : ready.includes(pack.id) ? '进入离线课' : prepared.includes(pack.id) ? '继续本课' : '开始本课' }}</button>
        <button v-if="!ready.includes(pack.id) && !(checking && prepared.includes(pack.id))" class="btn btn-line" :disabled="opening || !!changing" @click="prepare(pack)">{{ changing === pack.id ? '正在准备…' : prepared.includes(pack.id) ? '补下载课包媒体' : '准备离线课' }}</button>
      </view>
    </view>
    <text v-if="message" class="muted" role="status">{{ message }}</text>
  </view>
</template>

<style scoped>
.course-packs { display: grid; gap: 14rpx; }
.course-title { font-weight: 800; }
.course-row { display: grid; gap: 8rpx; }
.course-intro { display: flex; align-items: center; gap: 14rpx; }
.course-cover { width: 100rpx; height: 90rpx; flex: none; border-radius: 12rpx; }
.course-copy { display: grid; gap: 5rpx; }
.course-name { font-weight: 700; }
.course-actions { display: flex; gap: 10rpx; flex-wrap: wrap; margin-top: 8rpx; }
.course-actions button { flex: 1 0 190rpx; min-height: 44px; }
.pack-ready { color: #287052; font-weight: 600; }
</style>
