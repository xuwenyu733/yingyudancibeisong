<template>
  <view class="page">
    <view class="page-head">
      <button class="page-back" aria-label="返回" @click="goBack" />
      <text class="page-title">学习周报</text>
    </view>

    <view v-if="loading" class="card muted" role="status">正在加载学习周报…</view>
    <view v-else-if="loadError" class="card">
      <text class="muted" role="alert">{{ loadError }}</text>
      <button class="btn btn-line" @click="load">重新加载周报</button>
    </view>

    <view v-else-if="report" class="card">
      <text class="kicker">近 7 天</text>
      <view class="heading">{{ title }}</view>
      <view class="stats">
        <view>
          <view class="num">{{ report?.studiedCount || 0 }}</view>
          <text class="muted">词次</text>
        </view>
        <view>
          <view class="num">{{ report?.accuracy || 0 }}%</view>
          <text class="muted">正确率</text>
        </view>
        <view>
          <view class="num">{{ report?.streak || 0 }}</view>
          <text class="muted">连续天数</text>
        </view>
      </view>
      <view class="chart">
        <view v-for="item in report?.daily || []" :key="item.date" class="chart-col">
          <view class="chart-bar" :style="{ height: barHeight(item.count) }" />
          <text class="day">{{ item.date.slice(5) }}</text>
        </view>
      </view>
      <button class="btn action" :disabled="!report || making" @click="makePoster">
        {{ making ? "生成中..." : "生成分享海报" }}
      </button>
    </view>

    <LearningEvidence v-if="report" :report="report" />
    <view v-if="report" class="card">
      <view class="heading">近 7 天答错的词</view>
      <text v-if="!report?.wrongTop.length" class="muted">{{ report.studiedCount ? '近 7 天没有答错的词。' : '近 7 天还没有练习记录。' }}</text>
      <view v-for="(word, index) in report.wrongTop" :key="index" class="weak">
        <text>{{ word.spelling }} · {{ word.meaning }}</text>
        <text class="count">答错 {{ word.wrongCount }} 次</text>
      </view>
      <text class="muted">以前的错词可以在复习小站继续练。</text>
    </view>

    <view v-if="posterPath" class="card preview">
      <view class="heading">海报预览</view>
      <image class="poster" :src="posterPath" mode="widthFix" @click="preview" />
      <button class="btn action" @click="savePoster">保存海报</button>
      <!-- #ifdef MP-WEIXIN -->
      <button class="btn btn-line" open-type="share">分享给好友</button>
      <!-- #endif -->
    </view>

    <canvas
      canvas-id="weeklyPoster"
      class="hidden-canvas"
      :style="{ width: '600px', height: '900px' }"
    />
  </view>
</template>

<script setup lang="ts">
import LearningEvidence from '../../components/LearningEvidence.vue';
import { computed, ref } from "vue";
import { onHide, onShareAppMessage, onShow } from "@dcloudio/uni-app";
import { fetchChildren, fetchWeekly } from "../../api";
import type { WeeklyReport } from "../../types/api";
import { ensureLogin } from "../../utils/auth";
import { errorMessage } from "../../utils/format";
import { drawWeeklyPoster } from "../../utils/poster";
import { capturePracticeProfile, requirePracticeProfile } from "../../utils/practice-storage";

const report = ref<WeeklyReport | null>(null);
const loading = ref(true);
const loadError = ref("");
const posterPath = ref("");
const making = ref(false);
let loadVersion = 0;
const title = computed(() =>
  report.value?.child ? `${report.value.child.nickname}的学习周报` : "学习周报",
);
const maxCount = computed(() =>
  Math.max(1, ...(report.value?.daily.map((item) => item.count) || [1])),
);

function barHeight(count: number) {
  return `${Math.round((count / maxCount.value) * 160)}rpx`;
}

function goBack() {
  const pages = getCurrentPages();
  if (pages.length > 1) {
    uni.navigateBack();
    return;
  }
  uni.switchTab({ url: "/pages/home/index" });
}

function makePoster() {
  if (!report.value || making.value) return;
  const version = loadVersion;
  making.value = true;
  const ctx = uni.createCanvasContext("weeklyPoster");
  drawWeeklyPoster(ctx, { title: title.value, report: report.value });
  ctx.draw(false, () => {
    setTimeout(() => {
      if (version !== loadVersion) return;
      uni.canvasToTempFilePath({
        canvasId: "weeklyPoster",
        width: 600,
        height: 900,
        destWidth: 600,
        destHeight: 900,
        success: (res) => {
          if (version !== loadVersion) return;
          posterPath.value = res.tempFilePath;
          uni.showToast({ title: "海报已生成", icon: "success" });
        },
        fail: () => {
          if (version !== loadVersion) return;
          uni.showToast({ title: "海报生成失败", icon: "none" });
        },
        complete: () => {
          if (version === loadVersion) making.value = false;
        },
      });
    }, 120);
  });
}

function preview() {
  if (!posterPath.value) return;
  uni.previewImage({ urls: [posterPath.value] });
}

function savePoster() {
  if (!posterPath.value) return;
  // #ifdef H5
  const link = document.createElement("a");
  link.download = "学习周报.png";
  link.href = posterPath.value;
  document.body.append(link);
  link.click();
  link.remove();
  // #endif
  // #ifndef H5
  uni.saveImageToPhotosAlbum({
    filePath: posterPath.value,
    success: () => uni.showToast({ title: "已保存", icon: "success" }),
    fail: () => {
      uni.showModal({
        title: "需要相册权限",
        content: "请在设置里允许保存到相册后重试",
        showCancel: false,
      });
    },
  });
  // #endif
}

onShareAppMessage(() => ({
  title: title.value,
  path: "/pages/home/index",
  imageUrl: posterPath.value || undefined,
}));

async function load() {
  const version = ++loadVersion;
  report.value = null;
  posterPath.value = "";
  making.value = false;
  loading.value = true;
  loadError.value = "";
  try {
    await fetchChildren();
    if (version !== loadVersion) return;
    const profile = capturePracticeProfile();
    const result = await fetchWeekly();
    if (version === loadVersion) {
      requirePracticeProfile(profile);
      report.value = result;
    }
  } catch (error) {
    if (version === loadVersion) loadError.value = errorMessage(error);
  } finally {
    if (version === loadVersion) loading.value = false;
  }
}
onShow(() => { if (ensureLogin()) void load(); });
onHide(() => { loadVersion++; });
</script>

<style scoped>
.heading {
  margin: 8rpx 0 16rpx;
  font-size: 36rpx;
  font-weight: 700;
}

.stats {
  display: flex;
  justify-content: space-between;
}

.num {
  font-size: 40rpx;
  font-weight: 700;
}

.chart {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  height: 220rpx;
  margin-top: 28rpx;
}

.chart-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 72rpx;
}

.chart-bar {
  width: 28rpx;
  border-radius: 999rpx;
  background: linear-gradient(180deg, #49c295, #2eb086);
}

.day {
  margin-top: 8rpx;
  color: #7a8499;
  font-size: 20rpx;
}

.weak {
  display: flex;
  justify-content: space-between;
  padding: 16rpx 0;
  border-top: 1rpx solid #ffe8e0;
}

.count {
  color: #d97706;
}

.action {
  margin-top: 28rpx;
}

.preview .poster {
  width: 100%;
  border-radius: 20rpx;
  background: #eef2f7;
}

.hidden-canvas {
  position: fixed;
  left: -9999px;
  top: -9999px;
  width: 600px;
  height: 900px;
}
</style>
