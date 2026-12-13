<script setup lang="ts">
import { computed, watch } from 'vue';
import { useFamilyPractice } from '../utils/family-practice';
import type { WeeklyReport } from '../types/api';
const props = defineProps<{ report: WeeklyReport | null }>();
const { cards, position, current, revealed, nextLabel, next, reset, rows } = useFamilyPractice(() => props.report);
watch(() => props.report?.child?.id, reset);
const labels = { meaning: '词义', listening: '听力', spelling: '拼写', context: '情境运用' };
const timeWindows = computed(() => (props.report?.recallWindows || []).filter(item => item.assigned > 0 || item.tested > 0 || (item.late ?? 0) > 0));
const practicedSkills = computed(() => (props.report?.skills || []).filter(skill => skill.attempted > 0));
import { homeActivityLabels } from '../utils/room-lesson';
const roomActivities = { ...homeActivityLabels, garden: '花园任务', 'garden-junior': '花园科学任务', 'garden-transfer': '新情境任务', 'garden-junior-transfer': '新情境科学任务', 'room-water': '给小苗浇水', 'room-share': '和伙伴分享草莓' };
</script>

<template>
  <view v-if="report?.child" class="card evidence">
    <text class="heading">单词记得怎么样</text>
    <view v-if="rows.length" class="attempt-summary">
      <text class="attempt-title">近 7 天 · 首答记录</text>
      <view class="attempt-items">
        <text v-for="row in rows" :key="row.label" class="attempt-count">{{ row.label }} {{ row.count }} 次</text>
      </view>
      <text class="muted">每个词每组只记第一次作答。小测和小屋任务单独统计。</text>
    </view>
    <view v-if="timeWindows.length" class="evidence-grid">
      <view v-for="window in timeWindows" :key="window.days" class="evidence-window">
        <text class="evidence-title">第 {{ window.days }} 天小测</text>
        <text v-if="window.tested">独立答对 {{ window.independentCorrect }} / {{ window.tested }} 词</text>
        <text v-else>{{ window.late ? '部分单词未按时测验' : '到期后再测' }}</text>
        <text class="muted">应测 {{ window.assigned }} 个词，按时测了 {{ window.tested }} 个{{ window.late ? ' · ' + window.late + ' 个词在小测结束后补测' : '' }}</text>
        <text v-if="window.cleanSample" class="muted">小测前 24 小时没练过的词，答对 {{ window.cleanCorrect }} / {{ window.cleanSample }}</text>
      </view>
    </view>
    <text v-else class="muted">学过新词后，可以在第 7 天和第 30 天做小测，看看哪些词还记得。</text>
    <view v-if="practicedSkills.length" class="skill-line">
      <text>记得较稳的词 / 累计练过的词</text>
      <text v-for="skill in practicedSkills" :key="skill.skill">{{ labels[skill.skill] }} {{ skill.secure }} / {{ skill.attempted }} 词</text>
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
      <text class="evidence-title">今晚怎么陪练</text>
      <text v-if="!current">{{ report.practiceSuggestion }}</text>
      <view v-if="cards.length" class="parent-cards">
        <view class="parent-card-live" role="status" aria-live="polite" aria-atomic="true">
          <template v-if="current">
            <text>{{ position + 1 }} / {{ cards.length }} · {{ current.reason }}</text>
            <text class="parent-question">{{ current.meaning }}</text>
            <text v-if="revealed" lang="en" class="parent-answer">{{ current.spelling }}</text>
            <text v-else>先让孩子说英文，再翻卡核对。</text>
          </template>
        </view>
        <view class="parent-actions">
          <button class="family-flip" @click="next">{{ nextLabel }}</button>
          <button v-if="current && (!revealed || position + 1 < cards.length)" class="family-close" @click="reset">收起</button>
          <text class="muted">口头练习，不计分</text>
        </view>
      </view>
    </view>
  </view>
</template>

<style scoped>
.evidence { display: grid; gap: 16rpx; }
.evidence-grid { display: grid; gap: 10rpx; }
.evidence-window { display: grid; gap: 6rpx; padding: 12rpx 16rpx; border-radius: 16rpx; background: #eff7f0; }
.evidence-title { font-weight: 800; }
.skill-line { display: flex; flex-wrap: wrap; gap: 6rpx 18rpx; color: #37614e; }
.attempt-summary, .parent-card-live {display:grid;gap:7px;overflow-wrap:anywhere}
.attempt-title {font-weight:800}
.attempt-items,.parent-actions {display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.attempt-count {border-radius:10px;padding:6px 10px;background:#eff6fb;color:#274b65;font-size:14px;font-weight:700}
.parent-cards {min-width:0;display:grid;gap:8px}
.parent-card-live:not(:empty){background:#fff;border:1px solid #cfe6db;padding:14px;border-radius:16px;text-align:center}
.parent-question,.parent-answer{color:#183656;font-size:20px;line-height:1.35;font-weight:800}
.parent-answer{color:#12634c;font-size:24px}
.parent-actions .family-flip,.parent-actions .family-close{width:auto;margin:0;background:#12654f;color:white;font-size:15px;font-weight:700;padding:10px 16px;border:1px solid #12654f;line-height:1.4;min-height:44px;border-radius:14px;cursor:pointer}
.parent-actions .family-close{color:#12654f;background:#fff}
.parent-actions button:focus-visible{outline:3px solid #c1650a;outline-offset:2px}
</style>
