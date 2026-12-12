<script setup lang="ts">
import { computed } from 'vue';
import type { WeeklyReport } from '../types/api';
const props = defineProps<{ report: WeeklyReport | null }>();
const labels = { meaning: '词义', listening: '听力', spelling: '拼写', context: '情境运用' };
const timeWindows = computed(() => props.report?.recallWindows || []);
import { homeActivityLabels } from '../utils/room-lesson';
const roomActivities = { ...homeActivityLabels, garden: '花园任务', 'garden-junior': '花园科学任务', 'garden-transfer': '新情境任务', 'garden-junior-transfer': '新情境科学任务', 'room-water': '给小苗浇水', 'room-share': '和伙伴分享草莓' };
</script>

<template>
  <section v-if="report?.child" class="card evidence">
    <h2>记住和用出来</h2>
    <div v-if="timeWindows.length" class="evidence-grid">
      <article v-for="window in timeWindows" :key="window.days">
        <h3>第 {{ window.days }} 天小测</h3>
        <p v-if="window.tested">独立答对 {{ window.independentCorrect }} / {{ window.tested }} 词</p>
        <p v-else>到期后再测</p>
        <p class="muted">已测 {{ window.tested }} / {{ window.assigned }} 词<span v-if="window.late"> · {{ window.late }} 词超出测验窗口</span></p>
        <p v-if="window.cleanSample" class="muted">测验前 24 小时未练过的词，答对 {{ window.cleanCorrect }} / {{ window.cleanSample }}</p>
      </article>
    </div>
    <p v-else class="muted">第 7 天和第 30 天的小测结果会显示在这里。</p>
    <div v-if="report.skills?.length" class="skill-line">
      <span v-for="skill in report.skills" :key="skill.skill">{{ labels[skill.skill] }} {{ skill.secure }} / {{ skill.attempted }} 词</span>
    </div>
    <div v-if="report.contextEvidence?.length">
      <h3>小屋英语任务</h3>
      <p v-for="item in report.contextEvidence" :key="item.activity" class="muted">
        {{ roomActivities[item.activity as keyof typeof roomActivities] || '情境任务' }}
        <span v-if="typeof item.completed === 'number'"> · 已完成 {{ item.completed }} 次</span>
        <span v-if="typeof item.assisted === 'number'"> · 借提示完成 {{ item.assisted }} 步</span>
        <span v-if="typeof item.independentCorrect === 'number' && item.steps"> · 首次独立做对 {{ item.independentCorrect }} / {{ item.steps }} 步</span>
      </p>
    </div>
    <div class="practice-tip">
      <h3>今晚可以怎么陪练</h3>
      <p>{{ report.practiceSuggestion }}</p>
    </div>
  </section>
</template>

<style scoped>
.evidence { display: grid; gap: 12px; padding: clamp(16px, 3vw, 24px); }
.evidence h2, .evidence h3, .evidence p { margin: 0; }
.evidence h3 { font-size: 1rem; }
.evidence-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr)); gap: 10px; }
.evidence article, .practice-tip { padding: 12px 14px; border-radius: 14px; background: #eff7f0; display: grid; gap: 5px; }
.skill-line { display: flex; flex-wrap: wrap; gap: 6px 15px; color: #37614e; font-weight: 600; }
</style>
