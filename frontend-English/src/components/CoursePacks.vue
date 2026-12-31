<script setup lang="ts">
import { onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { CoursePack } from '../utils/course-packs';
import { rememberWordSelection, selectedPracticeChild } from '../utils/practice-storage';
import { useCourseShelf } from '../utils/course-shelf';

import type { TodayTask } from '../types/api';

const emit = defineEmits<{ (event: 'review'): void }>();
const props = defineProps<{ grade?: number; childId?: string; locked?: boolean; receipt?: string; plan?: TodayTask | null }>();
const router = useRouter();
const { packs, covers, offers, challenges, beginChallenge, suggested, changing, prepared, ready, unfinished, checking, opening, message, messageFor, blockedByPreparation,failed, load, refresh, reset, prepare } = useCourseShelf(props);
onMounted(load);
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
  void router.push({path:'/study',query:{mode:'review',from:'tasks',selection}})
    .then(result=>{if(result)fail()}).catch(fail).finally(()=>{opening.value=false});
}
function start(pack: CoursePack) {
  if (props.locked || opening.value || blockedByPreparation(pack) || offers.value[pack.id]?.blocked || props.childId !== selectedPracticeChild()) return;
  opening.value = true;
  void router.push({ path: '/study', query: { from: 'tasks', course: pack.id, unitId: pack.unitId } }).then(failure=>{if(failure)failed(pack,'暂时无法打开本课，请稍后重试。')}).catch(()=>failed(pack,'暂时无法打开本课，请稍后重试。'))
    .finally(() => { opening.value = false; });
}
function openChallenge(pack: CoursePack) {
  if (props.locked || !beginChallenge(pack)) return;
  void router.push({ path: '/partner', state: { openCourse: true } })
    .catch(() => { message.value = '小屋暂时没有打开，请再试一次。'; })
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
      <button type="button" class="course-intro" :disabled="locked || opening || blockedByPreparation(pack) || offers[pack.id]?.blocked" @click="start(pack)">
        <span class="course-cover" aria-hidden="true"><img :src="covers[pack.id]?.src" :style="covers[pack.id]?.style" alt="" /></span>
        <span class="course-copy">
          <strong>{{ pack.title }}</strong>
          <span class="muted">{{ pack.description }}</span>
          <small class="muted course-size">{{ offers[pack.id]?.progress || (pack.words.length + ' 个词') }}{{ pack.sample ? ' · 短练习' : '' }}</small>
          <span v-if="offers[pack.id]" class="muted offer" role="status">{{ offers[pack.id]?.label }}</span>
          <span v-else-if="ready.includes(pack.id)" class="pack-ready">可离线学习 · 答案联网后补交</span>
          <span v-else-if="prepared.includes(pack.id)" class="muted" role="status">{{ checking ? '正在检查离线课…' : '进度已保存，联网后可以补齐音频和图片。' }}</span>
        </span>
      </button>
      <div v-if="offers[pack.id]?.blocked" class="course-actions">
        <button type="button" class="btn course-review" v-if="offers[pack.id]?.known" :disabled="locked || opening || !!changing" @click="reviewThisCourse(pack)">只练本课已学的 {{ offers[pack.id]?.known }} 个词</button>
        <button class="btn line" type="button" @click="emit('review')" :disabled="locked || opening || !!changing">回顾学过的词（不限本课）</button>
      </div>
      <div v-else class="course-actions">
        <button class="btn" type="button" :disabled="locked || opening || blockedByPreparation(pack)" @click="start(pack)">{{ unfinished.includes(pack.id) ? '继续本课' : ready.includes(pack.id) ? '进入离线课' : prepared.includes(pack.id) ? '继续本课' : offers[pack.id]?.action || '开始本课' }}</button>
        <button v-if="!ready.includes(pack.id) && !(checking && prepared.includes(pack.id))" class="btn line" type="button" :disabled="locked || opening || !!changing" @click="prepare(pack)">{{ changing === pack.id ? '正在准备…' : prepared.includes(pack.id) ? '补齐音频和图片' : '准备离线课' }}</button>
      </div>
      <span v-if="message && messageFor===pack.id" class="muted" role="status">{{pack.title}} · {{message}}</span>
      <div v-if="challenges[pack.id]" class="course-room-action">
        <span class="challenge-state">{{ challenges[pack.id]?.done ? '小屋任务已完成' : '把学过的词用起来' }}</span>
        <button class="course-challenge" type="button" :disabled="locked || opening || !!changing" @click="openChallenge(pack)">{{ challenges[pack.id]?.label }}</button>
      </div>
    </article>
    <p v-if="message && !messageFor" class="muted" role="status">{{ message }}</p>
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
.course-cover { display:block; position:relative; overflow:hidden; flex:none; background:#f8f4df; width:86px;height:80px;border-radius:19px; }
.course-cover img { display:block; position:absolute; top:0; left:0; width:100%; height:100%; max-width:none; object-fit:cover; }
.course-room-action { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; width:100%; gap:6px 10px;
  padding:7px 8px 7px 14px; box-sizing:border-box; border-radius:17px; background:#eaf6ed; color:#21594d; }
.challenge-state { font-size:14px; font-weight:650; }
.course-challenge { flex:0 1 auto; margin:0; max-width:100%; min-height:44px; padding:9px 14px; border:1px solid #c8e4d8; border-radius:13px;
  background:#fff; color:#075f4c; font:inherit; font-weight:750; line-height:1.45; cursor:pointer; white-space:normal; }
.course-challenge::after {border:0;}
.course-challenge:is(:hover,:active) {background:#fffcf1;box-shadow:0 3px 10px #165e4210;}
@media(max-width:355px) { .course-challenge {flex:1 1 100%;} .course-room-action {padding:9px;} }
</style>
