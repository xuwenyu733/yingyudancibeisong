<script setup lang="ts">
import { onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { coverForCourse, type CoursePack } from '../utils/course-packs';
import { selectedPracticeChild } from '../utils/practice-storage';
import { useCourseShelf } from '../utils/course-shelf';

import type { TodayTask } from '../types/api';

const emit = defineEmits<{ (event: 'review'): void }>();
const props = defineProps<{ grade?: number; childId?: string; locked?: boolean; receipt?: string; plan?: TodayTask | null }>();
const router = useRouter();
const { packs, offers, suggested, changing, prepared, ready, unfinished, checking, opening, message, load, refresh, reset, prepare } = useCourseShelf(props);
onMounted(load);
watch(() => props.childId, reset);
watch(() => props.receipt, () => { void refresh(); });

function start(pack: CoursePack) {
  if (props.locked || opening.value || changing.value || offers.value[pack.id]?.blocked || props.childId !== selectedPracticeChild()) return;
  opening.value = true;
  void router.push({ path: '/study', query: { from: 'tasks', course: pack.id, unitId: pack.unitId } })
    .finally(() => { opening.value = false; });
}
function startSuggestion() {
  const pack = suggested.value;
  if (pack) start(pack);
}
defineExpose({ suggested, startSuggestion });
</script>

<template>
  <section v-if="packs.length" class="card course-packs" aria-labelledby="course-heading">
    <h2 id="course-heading">主题课包</h2>
    <article v-for="pack in packs" :key="pack.id" class="course-row" :data-course-id="pack.id">
      <button type="button" class="course-intro" :disabled="locked || opening || !!changing" @click="offers[pack.id]?.blocked ? emit('review') : start(pack)">
        <img class="course-cover" :src="coverForCourse(pack)" alt="" />
        <span class="course-copy">
          <strong>{{ pack.title }}</strong>
          <span class="muted">{{ pack.description }}</span>
          <small class="muted course-size">{{ pack.words.length }} 个词{{ pack.sample ? ' · 短练习' : '' }}</small>
          <span v-if="offers[pack.id]" class="muted offer" role="status">{{ offers[pack.id]?.label }}</span>
          <span v-else-if="ready.includes(pack.id)" class="pack-ready">可离线学习 · 答案联网后补交</span>
          <span v-else-if="prepared.includes(pack.id)" class="muted" role="status">{{ checking ? '正在检查离线课…' : '进度已保存，联网后可以补齐音频和图片。' }}</span>
        </span>
      </button>
      <div v-if="offers[pack.id]?.blocked" class="course-actions">
        <button class="btn line" type="button" @click="emit('review')" :disabled="locked || opening || !!changing">回顾学过的词</button>
      </div>
      <div v-else class="course-actions">
        <button class="btn" type="button" :disabled="locked || opening || !!changing" @click="start(pack)">{{ unfinished.includes(pack.id) ? '继续本课' : ready.includes(pack.id) ? '进入离线课' : prepared.includes(pack.id) ? '继续本课' : '开始本课' }}</button>
        <button v-if="!ready.includes(pack.id) && !(checking && prepared.includes(pack.id))" class="btn line" type="button" :disabled="locked || opening || !!changing" @click="prepare(pack)">{{ changing === pack.id ? '正在准备…' : prepared.includes(pack.id) ? '补齐音频和图片' : '准备离线课' }}</button>
      </div>
    </article>
    <p v-if="message" class="muted" role="status">{{ message }}</p>
  </section>
</template>

<style scoped>
.course-packs { margin-top: 18px; padding: clamp(16px, 3vw, 26px); }
.course-packs h2, .course-row h3, .course-row p { margin: 0; }
.course-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; padding-top: 14px; gap: 14px; }
.course-intro { flex: 1 1 360px; display:flex; align-items:center; gap:14px; background:transparent; text-align:left; border:0; padding:0; font:inherit; color:inherit; cursor:pointer; }
.course-intro strong { font-size: 18px; }
.course-intro:hover strong { color:#086750; text-decoration:underline; }
.course-cover { width: 76px; height: 64px; object-fit: cover; border-radius: 12px; margin: 0; }
.course-copy { flex: 1 1 230px; display: grid; gap: 6px; }
.course-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.course-actions button { min-height: 44px; }
.pack-ready { color: #287052; font-weight: 600; font-size: 0.9rem; }
.course-row + .course-row {margin-top:16px;border-top:1px solid #ddeee7;padding-top:18px;}
.course-size {font-size:13px; font-weight:600; color:#33665b;}
.course-packs .offer { display:block; color:#386658; margin-top:5px; line-height:1.5; }
</style>
