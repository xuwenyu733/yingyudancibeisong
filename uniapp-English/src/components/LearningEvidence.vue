<script setup lang="ts">
import { computed, ref, watch, onUnmounted } from 'vue';
import { useReplyAudio } from '../utils/revisit';
import { useFamilyPractice, checkDetails, trainingPlan } from '../utils/family-practice';
import type { SkillFocus, WeeklyReport } from '../types/api';
const props = defineProps<{ report: WeeklyReport | null }>();
const { cards, position, current, revealed, nextLabel, next, previous, recallAgain, reset, rows, volume } = useFamilyPractice(() => props.report);
const {pronounce,cancel,hint:audioNotice}=useReplyAudio()
watch(() => current.value?.id, id => {
  cancel()
  if(!id && position.value>=0)reset()
})
watch(revealed, open => { if(!open)cancel() })
onUnmounted(cancel)
watch(() => props.report?.child?.id, reset);
const labels = { meaning: '词义', listening: '听力', spelling: '拼写', context: '情境运用' };
const timeWindows = computed(() => (props.report?.recallWindows || []).filter(item => item.assigned > 0 || item.tested > 0 || (item.late ?? 0) > 0 || !!item.lateSyncPending));
const practicedSkills = computed(() => (props.report?.skills || []).filter(skill => skill.attempted > 0));
import { homeActivityLabels } from '../utils/room-lesson';
const roomActivities = { ...homeActivityLabels, garden: '花园任务', 'garden-junior': '花园科学任务', 'garden-transfer': '新情境任务', 'garden-junior-transfer': '新情境科学任务', 'room-water': '给小苗浇水', 'room-share': '和伙伴分享草莓' };
import { capturePracticeProfile, practiceProfileIsCurrent } from '../utils/practice-storage';
const plan = computed(() => trainingPlan(props.report));
const issue = ref('');
const launching = ref(false);
let profile = capturePracticeProfile();
watch(() => props.report, () => { profile = capturePracticeProfile(); issue.value = ''; launching.value = false; });
function train(focus: SkillFocus) {
  if (launching.value || !plan.value) return;
  if (!practiceProfileIsCurrent(profile) || props.report?.child?.id !== profile.childId) {
    issue.value = '学习档案已切换，请重新打开周报。'; return;
  }
  launching.value = true;
  issue.value = '';
  uni.navigateTo({ url: '/pages/study/play?mode=review&focus=' + focus,
    fail() { issue.value = '暂时没能打开练习，请稍后再试。'; },
    complete() { launching.value = false; },
  });
}
</script>

<template>
  <view v-if="report?.child" class="card evidence">
    <text class="heading">单词记得怎么样</text>
    <view v-if="rows.length || report.assessmentOnlyDays || report.historicalRecall?.activeSubmitted" class="attempt-summary">
      <text class="attempt-title">{{ rows.length ? '近 7 天 · 首答记录' : '记忆小测记录' }}</text>
      <view v-if="rows.length" class="attempt-items">
        <text v-for="row in rows" :key="row.label" class="attempt-count">{{ row.label }} {{ row.count }} 次</text>
      </view>
      <text v-if="rows.length" class="muted">{{volume}}每个词每组只记第一次作答。小测和小屋任务单独统计。</text>
      <text v-if="report.assessmentOnlyDays" class="muted">近 7 天有 {{ report.assessmentOnlyDays }} 天做了记忆小测、没做普通练习。这些天算入连续天数，不增加练习词次。</text>
      <text v-if="report.historicalRecall && report.historicalRecall.activeSubmitted" class="muted">在用词的七天测验累计交卷 {{report.historicalRecall.activeSubmitted}} 词，其中按时 {{ report.historicalRecall.activeTimely }} 词。下方按本周开放窗口统计。</text>
    </view>
    <view v-if="timeWindows.length" class="evidence-grid">
      <view v-for="window in timeWindows" :key="window.days" class="evidence-window recall-window" :class="{ 'recall-month': window.days === 30 }">
        <view class="recall-head">
          <text class="evidence-title">第 {{ window.days }} 天小测</text>
          <text v-if="window.pending" class="recall-state">{{ window.pending }} 词待测</text>
        </view>
        <text v-if="window.tested" class="recall-result">独立答对 {{ window.independentCorrect }} / {{ window.tested }} 词</text>
        <text v-else>{{ window.pending ? '可先做小测，再复习' : window.lateSyncPending ? '已补交，完成时间待核实' : window.missed || window.late ? '本次未按时完成' : '到期后再测' }}</text>
        <text class="muted">应测 {{ window.assigned }} 个词，按时测了 {{ window.tested }} 个{{ window.late ? ' · ' + window.late + ' 个词在小测结束后补测' : '' }}</text>
        <text v-for="(note,i) in checkDetails(window)" :key="note" class="muted" :class="{ 'recall-due': i === 0 && !!window.pending }">{{ note }}</text>
      </view>
    </view>
    <text v-else class="muted">学过新词后，可以在第 7 天和第 30 天做小测，看看哪些词还记得。</text>
    <view v-if="report.recallPace?.tested" class="recall-pace">
      <text class="pace-title">复习节奏</text>
      <text>近 60 天内，最近 {{ report.recallPace.tested }} 次有效小测首答中，独立答对 {{ report.recallPace.correct }} 次。{{ report.recallPace.shortenHardWords ? '反复出错的词会提前复习，连续独立写对后恢复原节奏。' : report.recallPace.tested < 8 ? '还在收集记录，暂按原计划复习。' : '按原计划复习。' }}</text>
    </view>
    <view v-if="plan" class="practice-path">
      <text class="practice-path-title">听、读、拼、写、用</text>
      <text class="practice-intro">近 7 天的首答记录。点一项练 1～3 个学过的词，先练这项里出错的词。</text>
      <view class="training-list">
        <button v-for="row in plan.rows" :key="row.focus" class="training-button" :disabled="launching" @click="train(row.focus)">
          <text class="training-name">{{ row.title }}</text>
          <text class="training-score">{{ row.count }}{{ row.helped ? ' · ' + row.helped : '' }}</text>
          <text class="training-go">去练习 ›</text>
        </button>
      </view>
      <text v-if="plan.breakdown?.silentReading" class="path-caption">另有 {{ plan.breakdown.silentReading }} 次听辨改为看词，已计入总词次，未计入听辨。</text>
      <text v-if="plan.breakdown?.other" class="path-caption">另有 {{ plan.breakdown.other }} 次旧版练习未记录题型。</text>
      <text v-if="plan.breakdown?.freshAttempted" class="path-caption">首次出示的补充例句中，无提示答对 {{ plan.breakdown.freshCorrect }} / {{ plan.breakdown.freshAttempted }} 次。补充例句仍待教师校对，仅供练习。</text>
      <text class="path-caption">拼块和选择单独统计。听力改看文字后不计入听辨。句子填词不能代表口语能力。</text>
      <text v-if="issue" class="path-caption" role="status">{{ issue }}</text>
      <text class="practice-path-title">未来 7 天 · 已排复习词数</text>
      <view class="training-range">
        <view v-for="day in plan.schedule" :key="day.day" class="training-day">
          <text class="training-day-count">{{ day.count }}</text>
          <view class="training-day-bar" :class="{empty:!day.count}" :style="{ height: day.height }" aria-hidden="true"></view>
          <text>{{ day.label }}</text>
        </view>
      </view>
      <text class="practice-intro">{{ plan.forecast }}这里只列已安排的词，之后的练习会改变排期。</text>
    </view>
    <view v-if="practicedSkills.length" class="skill-line">
      <text>多日稳定表现 / 累计练过的词（词义与听辨含选择题）</text>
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
          <button v-if="current && revealed && current.audioUrl" class="family-close" @click="pronounce(current)">听这个词</button>
          <button v-if="current && revealed" class="family-close" @click="recallAgain">遮住再想</button>
          <button v-if="current && position>0" class="family-close" @click="previous">上一个词</button>
          <text v-if="audioNotice" role="status">{{audioNotice}}</text>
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
.evidence-grid .recall-window{display:grid;align-content:start;gap:8px;min-width:0;padding:15px;border:1px solid #d1e7db;border-radius:16px;background:#f4fbf6;line-height:1.55;overflow-wrap:anywhere}
.evidence-grid .recall-month{background:#f5f8ff;border-color:#dbe3f7}
.recall-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;color:#173c36}
.recall-head .recall-state{display:inline-flex;align-items:center;font-size:13px;font-weight:700;line-height:1.5;color:#704301;background:#fff0c7;padding:3px 9px;border-radius:14px}
.recall-window .recall-result{font-size:18px;font-weight:750;color:#12634c}
.recall-month .recall-result{color:#284f8b}
.recall-window .muted,.evidence .recall-pace{display:block;font-size:14px;line-height:1.6;color:#415d61}
.recall-window .recall-due{color:#744407;font-weight:650;background:#fff7e0;padding:7px 9px;border-radius:10px}
.evidence .recall-pace{padding:12px 14px;border-left:4px solid #65b899;background:#f6faf8;border-radius:6px 12px 12px 6px}
.recall-pace .pace-title{display:block;font-size:15px;font-weight:750;color:#155642;margin-bottom:3px}

.practice-path {display:grid;gap:10px;min-width:0;margin-top:8px}
.practice-path-title {display:block;font-size:17px;font-weight:750;color:#144b41}
.practice-intro,.path-caption {font-size:13px;color:#46625a;line-height:1.6}
.training-list {display:grid;gap:6px;min-width:0}
.training-button {box-sizing:border-box;display:grid;grid-template-columns:1fr auto;gap:4px 10px;align-items:center;min-height:52px;width:100%;max-width:100%;margin:0;padding:9px 12px;border-radius:12px;border:1px solid #cce5db;background:#f3faf6;text-align:left;color:#114c42;font-size:15px;line-height:1.45}
.training-button::after {border:none}
.training-button:focus-visible {outline:3px solid #996200;outline-offset:1px}
.training-button:active {background:#d6efe6}
.training-name {font-weight:750}
.training-score {display:block;color:#3d635b;font-size:13px}
.training-go {grid-column:2;grid-row:1/3;color:#075f51;font-size:14px;font-weight:700;white-space:nowrap}
.training-range {margin-top:5px;display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px;align-items:end}
.training-day {display:grid;justify-items:center;gap:4px;min-width:0;font-size:12px;color:#46625a}
.training-day-count {font-size:14px;font-weight:700;color:#165544}
.training-day-bar {width:min(68%,18px);border-radius:6px;background:#318269}
.training-day-bar.empty {background:#c1d7ce}
</style>
