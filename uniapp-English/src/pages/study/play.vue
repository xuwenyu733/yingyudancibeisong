<template>
  <view class="study">
    <view class="bar">
      <button class="exit" :disabled="saving" @click="back">← 返回</button>
      <text v-if="draft" class="muted">第 {{ draft.cursor + 1 }} / {{ draft.steps.length }} 题</text>
      <text class="tag">{{ title }}</text>
    </view>
    <view v-if="loading" class="card">正在加载本组练习…</view>
    <view v-else-if="!word || !draft" class="card">{{ error || '这一组暂时没有单词' }} <button v-if="error" class="btn btn-line" @click="practice.reload">重试</button></view>
    <view v-else>
      <view class="prompt">{{ currentStep?.retry ? '再试一次 · ' : '' }}{{ prompt }}</view>
      <view class="card quiz">
        <view class="quiz-copy">
          <view v-if="draft.picked || exercise === 'read'" class="spell">{{ word.spelling }}</view>
          <view v-else-if="exercise === 'listen'" class="spell ghost">🔊</view>
          <view v-else class="meaning">{{ word.meaning }}</view>
          <text v-if="draft.picked" class="meaning-line">{{ word.meaning }}</text>
          <text v-if="draft.picked" class="example">{{ word.example }}</text>
          <text v-else-if="cloze || spellingHint" class="blank">{{ cloze || '以 ' + spellingHint + ' 开头' }}</text>
          <button v-if="draft.picked || exercise === 'listen' || exercise === 'read'" class="play" @click="replay">听发音</button>
          <text v-if="expression" class="example">{{ expression }}</text>
          <button v-if="exercise === 'listen' && !draft.picked" class="play" @click="useReading">音频播不了？看词作答</button>
        </view>
        <image class="quiz-art" src="/static/illustrations/study-card.png" mode="aspectFill" />
      </view>
      <view v-if="exercise === 'write' && !draft.picked" class="write-box">
        <input v-model="typed" @input="persist" class="write-input" type="text" aria-label="英文拼写" maxlength="200" placeholder="输入英文单词" @confirm="choose(typed)" />
        <button class="btn submit" :disabled="!typed.trim()" @click="choose(typed)">提交</button>
      </view>
      <view v-else-if="options.length" class="choices">
        <button v-for="(option, i) in options" :key="option" class="choice" :class="draft.picked ? (option === expected ? 'right' : option === draft.picked ? 'wrong' : '') : ''" :disabled="!!draft.picked" @click="choose(option)">
          <text class="letter">{{ letters[i] }}</text><text>{{ picture(option) ? picture(option) + ' ' : '' }}{{ option }}</text>
        </button>
      </view>
      <view v-if="draft.picked" class="rate-card card" aria-live="polite">
        <text class="rate-title">{{ draft.correct ? '答对了' : wrongHint }}</text>
        <button class="btn" :disabled="saving" @click="next">{{ saving ? '保存中…' : saveFailed ? '重试保存' : draft.cursor + 1 === draft.steps.length ? '完成练习' : '下一题' }}</button>
      </view>
      <view v-if="error" class="card" role="status">{{ error }} · {{ storageFailed ? '请留在本页重试' : '本组答案保存在这台设备' }}</view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onLoad, onUnload } from '@dcloudio/uni-app';
import { usePlayerStore } from '../../stores/player';
import { usePractice } from '../../utils/use-practice';
import { loadWrongDetails, saveWrongDetails } from '../../utils/sessionReport';

let mode: 'normal' | 'review' = 'normal';
let unitId = '';
const player = usePlayerStore();
const letters = ['A', 'B', 'C', 'D'];
const practice = usePractice((result, wrong) => {
  saveWrongDetails(wrong.map(({ word, userAnswer }) => ({ wordId: word.id, spelling: word.spelling, meaning: word.meaning, mode: word.exercise === 'write' ? 'zh2en' : word.exercise, userAnswer })));
  player.applySessionReward({ earnedPoints: result.earnedPoints ?? 0, balance: result.balance ?? player.points, eventId: result.eventId, learned: result.learned, reviewed: result.reviewed });
  const fields = { unitId, mode, correct: result.correct, total: result.total, earned: result.earnedPoints ?? 0, balance: result.balance ?? player.points, learned: result.learned ?? 0, reviewed: result.reviewed ?? 0, retryWords: result.retryWords };
  const query = Object.entries(fields).map(([key, value]) => key + '=' + encodeURIComponent(String(value))).join('&');
  uni.redirectTo({ url: '/pages/study/result?' + query });
});
const { draft, word, currentStep, typed, title, exercise, prompt, options, expected, error, loading, saving, saveFailed, storageFailed, spellingHint, cloze, expression, wrongHint, choose, next, replay, useReading, picture, persist } = practice;
onLoad((query) => {
  mode = query?.mode === 'review' ? 'review' : 'normal';
  unitId = String(query?.unitId || '');
  const wordIds = query?.retest === '1' ? loadWrongDetails().map((item) => item.wordId) : undefined;
  void practice.load({ mode, unitId: unitId || undefined, focus: query?.focus === 'today' ? 'today' : undefined, wordIds });
});
onUnload(practice.dispose);
function back() { uni.switchTab({ url: mode === 'review' ? '/pages/wrong/index' : '/pages/home/index' }); }
</script>

<style scoped>
.study {
  min-height: 100vh;
  padding: calc(
      24rpx + max(
        var(--status-bar-height, 0px),
        var(--app-status-bar, 0px),
        env(safe-area-inset-top, 0px)
      )
    )
    28rpx calc(40rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
  background:
    radial-gradient(900rpx 320rpx at 10% 0%, #fff6df 0%, transparent 55%),
    linear-gradient(180deg, #fbfaf7 0%, #eef6ef 100%);
}

.bar {
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
  gap: 16rpx;
  width: 100%;
}

.brand {
  flex: none;
  margin-left: auto;
  text-align: right;
}

.brand-title {
  display: block;
  font-weight: 800;
  font-size: 28rpx;
}

.brand-sub {
  display: block;
  color: #6b7c8f;
  font-size: 20rpx;
}

.exit {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 64rpx;
  padding: 0 22rpx;
  border-radius: 999rpx;
  background: #fff;
  color: #1d3557;
  font-size: 24rpx;
  font-weight: 700;
  border: 2rpx solid #e6eee9;
}

.track-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin: 18rpx 0 22rpx;
}

.track-row .progress {
  flex: 1;
}

.prompt {
  text-align: center;
  font-size: 36rpx;
  font-weight: 800;
  margin-bottom: 16rpx;
}

.box-row {
  display: flex;
  align-items: center;
  gap: 16rpx;
  margin-bottom: 16rpx;
}

.box-label {
  font-size: 22rpx;
  color: #6b7c8f;
  font-weight: 700;
}

.dots {
  display: flex;
  gap: 10rpx;
}

.dot {
  width: 18rpx;
  height: 18rpx;
  border-radius: 50%;
  background: #e6eee9;
}

.dot.on {
  background: #2eb086;
}

.quiz {
  position: relative;
  text-align: left;
  min-height: 380rpx;
  padding: 28rpx 24rpx 32rpx;
  overflow: hidden;
  background: #ffffff;
  display: flex;
  align-items: center;
}

.quiz-copy {
  position: relative;
  z-index: 2;
  flex: 1;
  min-width: 0;
  max-width: 46%;
  padding-right: 4rpx;
}

.quiz-art {
  position: absolute;
  top: 0;
  right: -48rpx;
  bottom: 0;
  z-index: 1;
  width: 72%;
  height: 100%;
  pointer-events: none;
  background: transparent;
}

.spell {
  font-size: 56rpx;
  font-weight: 800;
  color: #1d3557;
  line-height: 1.2;
}

.spell.ghost {
  color: #9ab0a4;
}

.meaning {
  font-size: 48rpx;
  font-weight: 800;
}

.blank {
  display: block;
  margin-top: 20rpx;
  font-size: 28rpx;
  line-height: 1.5;
  color: #249672;
  font-weight: 600;
}

.meaning-line {
  display: block;
  margin-top: 12rpx;
  font-size: 32rpx;
  color: #1d3557;
}

.your-answer {
  display: block;
  margin-top: 12rpx;
  color: #ff5d8f;
  font-size: 28rpx;
}

.play {
  margin: 20rpx 0 0;
  width: 240rpx;
  height: 72rpx;
  line-height: 72rpx;
  border-radius: 999rpx;
  background: #fff;
  color: #249672;
  font-size: 26rpx;
  font-weight: 700;
  border: 3rpx solid #c9e8da;
}

.play.small {
  width: 200rpx;
}

.quiz-copy .tag {
  margin-bottom: 12rpx;
}

.phonetic,
.example,
.hint,
.tip {
  display: block;
  margin-top: 12rpx;
  color: #6b7c8f;
}

.choices {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16rpx;
  margin-top: 8rpx;
}

.choice {
  min-height: 100rpx;
  margin: 0;
  padding: 0 18rpx;
  display: flex;
  align-items: center;
  gap: 14rpx;
  background: #ffffff;
  color: #1d3557;
  border-radius: 24rpx;
  font-size: 28rpx;
  border: 3rpx solid #e6eee9;
  font-weight: 700;
  text-align: left;
}

.letter {
  width: 44rpx;
  height: 44rpx;
  border-radius: 12rpx;
  background: #e8f7f0;
  color: #249672;
  text-align: center;
  line-height: 44rpx;
  font-size: 22rpx;
  flex-shrink: 0;
}

.right {
  background: #e8f8ee;
  color: #15803d;
  border-color: #9ad7b5;
}

.wrong {
  background: #fdecec;
  color: #b91c1c;
  border-color: #f0b4b4;
}

.rate-card {
  text-align: center;
  margin-top: 8rpx;
}

.rate-title {
  display: block;
  font-weight: 800;
  margin-bottom: 20rpx;
}

.rate-row {
  display: flex;
  gap: 12rpx;
}

.rate {
  flex: 1;
  height: 96rpx;
  line-height: 1.2;
  padding: 18rpx 8rpx;
  border-radius: 24rpx;
  font-size: 24rpx;
  font-weight: 700;
  background: #f7faf8;
  color: #1d3557;
  border: 3rpx solid #e6eee9;
}

.rate.again {
  background: #fff0f3;
  border-color: #ffc9d6;
  color: #ff5d8f;
}

.rate.hard {
  background: #fff7e0;
  border-color: #ffe29a;
  color: #c98500;
}

.rate.good {
  background: #e8f7f0;
  border-color: #9ad7b5;
  color: #249672;
}

.rate[disabled] {
  opacity: 0.35;
}

.write-box {
  margin-top: 20rpx;
}

.write-input {
  height: 96rpx;
  padding: 0 28rpx;
  border-radius: 28rpx;
  background: #ffffff;
  border: 3rpx solid #e6eee9;
  font-size: 34rpx;
  text-align: center;
}

.submit {
  margin-top: 20rpx;
}

.heading {
  font-size: 36rpx;
  font-weight: 800;
  margin-bottom: 8rpx;
}

.empty {
  text-align: center;
  padding: 48rpx 24rpx;
}

.empty-art {
  display: block;
  width: 100%;
  height: 260rpx;
  margin: 0 auto 16rpx;
  border-radius: 24rpx;
  background: #ffffff;
}

.action {
  margin-top: 28rpx;
}
</style>
