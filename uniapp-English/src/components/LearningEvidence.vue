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
  <view v-if="report?.child" class="card evidence">
    <text class="heading">记住和用出来</text>
    <view v-if="timeWindows.length" class="evidence-grid">
      <view v-for="window in timeWindows" :key="window.days" class="evidence-window">
        <text class="evidence-title">第 {{ window.days }} 天小测</text>
        <text v-if="window.tested">独立答对 {{ window.independentCorrect }} / {{ window.tested }} 词</text>
        <text v-else>到期后再测</text>
        <text class="muted">已测 {{ window.tested }} / {{ window.assigned }} 词{{ window.late ? ' · ' + window.late + ' 词超出测验窗口' : '' }}</text>
        <text v-if="window.cleanSample" class="muted">测验前 24 小时未练过的词，答对 {{ window.cleanCorrect }} / {{ window.cleanSample }}</text>
      </view>
    </view>
    <text v-else class="muted">第 7 天和第 30 天的小测结果会显示在这里。</text>
    <view v-if="report.skills?.length" class="skill-line">
      <text v-for="skill in report.skills" :key="skill.skill">{{ labels[skill.skill] }} {{ skill.secure }} / {{ skill.attempted }} 词</text>
    </view>
    <view v-if="report.contextEvidence?.length" class="evidence-window">
      <text class="evidence-title">小屋英语任务</text>
      <text v-for="item in report.contextEvidence" :key="item.activity" class="muted">
        {{ roomActivities[item.activity as keyof typeof roomActivities] || '情境任务' }}
        <text v-if="typeof item.completed === 'number'"> · 已完成 {{ item.completed }} 次</text>
        <text v-if="typeof item.assisted === 'number'"> · 借提示完成 {{ item.assisted }} 步</text>
        <text v-if="typeof item.independentCorrect === 'number' && item.steps"> · 首次独立做对 {{ item.independentCorrect }} / {{ item.steps }} 步</text>
      </text>
    </view>
    <view class="evidence-window">
      <text class="evidence-title">今晚可以怎么陪练</text>
      <text>{{ report.practiceSuggestion }}</text>
    </view>
  </view>
</template>

<style scoped>
.evidence { display: grid; gap: 16rpx; }
.evidence-grid { display: grid; gap: 10rpx; }
.evidence-window { display: grid; gap: 6rpx; padding: 12rpx 16rpx; border-radius: 16rpx; background: #eff7f0; }
.evidence-title { font-weight: 800; }
.skill-line { display: flex; flex-wrap: wrap; gap: 6rpx 18rpx; color: #37614e; }
</style>
