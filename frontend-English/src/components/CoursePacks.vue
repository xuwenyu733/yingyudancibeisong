<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { courseMatchesGrade, coverForCourse, loadCourseCatalog, prepareCourse, type CoursePack } from '../utils/course-packs';
import { readPreparedLesson, readPractice, selectedPracticeChild } from '../utils/practice-storage';
import { courseTrackSuffix } from '../utils/course-samples';

const props = defineProps<{ grade?: number; childId?: string; receipt?: string }>();
const router = useRouter();
const all = ref<CoursePack[]>([]);
const changing = ref<CoursePack['id']>();
const ready = ref<string[]>([]);
const unfinished = ref<string[]>([]);
const message = ref('');
const opening = ref(false);
let preparationVersion = 0;
const packs = computed(() => all.value.filter(pack => courseMatchesGrade(pack.id, props.grade) || ready.value.includes(pack.id)));
function refresh() {
  ready.value = all.value.filter(pack => readPreparedLesson(pack.id)).map(pack => pack.id);
  unfinished.value = all.value.filter(pack => {
    const draft = readPractice('normal|' + pack.unitId + '||' + courseTrackSuffix(pack.id));
    return draft && (draft.picked || draft.answers.length || draft.typed?.trim());
  }).map(pack => pack.id);
}
onMounted(async () => { try { all.value = await loadCourseCatalog(); refresh(); } catch { /* Daily study remains available. */ } });
watch(() => props.childId, () => {
  preparationVersion++;
  changing.value = undefined;
  message.value = '';
  refresh();
});
watch(() => props.receipt, refresh);

async function prepare(pack: CoursePack) {
  if (changing.value || opening.value || props.childId !== selectedPracticeChild()) return;
  const version = ++preparationVersion;
  changing.value = pack.id;
  message.value = '';
  try { await prepareCourse(pack); if (version === preparationVersion) message.value = '这节课已存好，可以断网学习。'; }
  catch (error) { if (version === preparationVersion) message.value = error instanceof Error ? error.message : '暂时无法准备课包'; }
  finally { if (version === preparationVersion) { changing.value = undefined; refresh(); } }
}

function start(pack: CoursePack) {
  if (opening.value || changing.value || props.childId !== selectedPracticeChild()) return;
  opening.value = true;
  void router.push({ path: '/study', query: { course: pack.id, unitId: pack.unitId } })
    .finally(() => { opening.value = false; });
}
</script>

<template>
  <section v-if="packs.length" class="card course-packs" aria-labelledby="course-heading">
    <h2 id="course-heading">主题课包</h2>
    <article v-for="pack in packs" :key="pack.id" class="course-row" :data-course-id="pack.id">
      <img class="course-cover" :src="coverForCourse(pack)" alt="" />
      <div class="course-copy">
        <h3>{{ pack.title }}</h3>
        <p class="muted">{{ pack.description }}</p>
        <small v-if="pack.sample" class="muted">{{ pack.words.length }} 词 · 学段样板</small>
        <p v-if="ready.includes(pack.id)" class="pack-ready">可离线学习 · 答案联网后补交</p>
      </div>
      <div class="course-actions">
        <button class="btn" type="button" :disabled="opening || !!changing" @click="start(pack)">{{ unfinished.includes(pack.id) ? '继续本课' : ready.includes(pack.id) ? '进入离线课' : '开始本课' }}</button>
        <button v-if="!ready.includes(pack.id)" class="btn line" type="button" :disabled="opening || !!changing" @click="prepare(pack)">{{ changing === pack.id ? '正在准备…' : '准备离线课' }}</button>
      </div>
    </article>
    <p v-if="message" class="muted" role="status">{{ message }}</p>
  </section>
</template>

<style scoped>
.course-packs { margin-top: 18px; padding: clamp(16px, 3vw, 26px); }
.course-packs h2, .course-row h3, .course-row p { margin: 0; }
.course-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; padding-top: 14px; gap: 14px; }
.course-cover { width: 76px; height: 64px; object-fit: cover; border-radius: 12px; margin: 0; }
.course-copy { flex: 1 1 230px; display: grid; gap: 6px; }
.course-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.course-actions button { min-height: 44px; }
.pack-ready { color: #287052; font-weight: 600; font-size: 0.9rem; }
</style>
