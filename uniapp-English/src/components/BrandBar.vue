<template>
  <view class="brand-card card">
    <view class="brand-left">
      <view>
        <text class="brand-title">单词闯关</text>
        <text class="brand-sub">小学 · 初中</text>
      </view>
    </view>
    <view class="brand-right">
      <view v-if="avatar" class="avatar-photo avatar-custom" :style="{background:avatar.bg,color:avatar.color}">{{ avatarLetter(label) }}</view>
      <image v-else
        class="avatar-photo" aria-hidden="true"
        src="/static/illustrations/xiaoyu-avatar.png?v=20261110w2"
        mode="aspectFill"
      />
      <view class="brand-child">
        <text class="child-name">{{ label }}</text>
        <text v-if="label !== '学习档案' && label !== '还没有孩子档案'" class="child-tag">当前孩子</text>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { onShow } from "@dcloudio/uni-app";
import { fetchChildren } from "../api";
import { AVATAR_OPTIONS, avatarLetter } from "../utils/avatar";
import { gradeLabel } from "../utils/format";
import { captureLearningSession, learningSessionIsCurrent } from "../utils/learning-session";
import { selectedPracticeChild } from "../utils/practice-storage";

const props = defineProps<{
  childText?: string;
}>();

const loaded = ref("");
const avatar = ref<typeof AVATAR_OPTIONS[number] | null>(null);
let refreshVersion = 0;
function syncAvatar(childId = selectedPracticeChild()) {
  avatar.value = null;
  if (!childId) return;
  try {
    const id = uni.getStorageSync("wq_avatar_" + childId);
    avatar.value = AVATAR_OPTIONS.find(item => item.id === id) || null;
  } catch { /* The default image also works without local storage. */ }
}

const label = computed(
  () =>
    props.childText ||
    loaded.value ||
    "学习档案",
);

async function refresh() {
  const version = ++refreshVersion;
  const session = captureLearningSession();
  const selected = selectedPracticeChild();
  loaded.value = "";
  syncAvatar(selected);
  if (props.childText || !session.token) return;
  try {
    const result = await fetchChildren();
    if (version !== refreshVersion || !learningSessionIsCurrent(session) ||
        (selected && selected !== selectedPracticeChild())) return;
    const current =
      result.items.find((item) => item.id === result.currentChildId) || result.items[0];
    if (current) {
      loaded.value = `${current.nickname} · ${gradeLabel(current.grade)}`;
      syncAvatar(current.id);
      return;
    }
    loaded.value = "还没有孩子档案";
  } catch {
    /* Keep the neutral badge until the active profile is available. */
  }
}

watch(
  () => props.childText,
  () => { void refresh(); },
);

onMounted(() => {
  void refresh();
});

onShow(() => {
  void refresh();
});
</script>

<style scoped>
.brand-card.card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  margin-top: 20rpx;
  min-height: 62px;
  box-shadow: 0 6rpx 16rpx rgba(29, 53, 87, 0.04);
}

.brand-left,
.brand-right {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.brand-left { flex: none; }

.brand-title {
  display: block;
  font-size: 14px;
  font-weight: 800;
  color: #1d3557;
  line-height: 1.2;
}

.brand-sub {
  display: block;
  margin-top: 3px;
  font-size: 12px;
  color: #50647c;
  line-height: 1.2;
}

.avatar-custom {display:flex; align-items:center; justify-content:center; font-weight:750; font-size:14px;}
.avatar-photo {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: #ffffff;
  flex-shrink: 0;
}

.brand-child {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}

.child-name {
  display: block;
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
  font-size: 13px;
  font-weight: 750;
  color: #1d3557;
  line-height: 1.38;
}

.child-tag {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999rpx;
  background: #e8f7f0;
  color: #075e4e;
  font-size: 11px;
  font-weight: 700;
  line-height: 1.3;
}
</style>
