<script setup lang="ts">
import { onLaunch } from "@dcloudio/uni-app";
import { useSessionStore } from "./stores/session";
import { usePlayerStore } from "./stores/player";
import { hydrateSafeArea } from "./utils/safe-area";
import { discardLegacyIdentity } from "./utils/child-privacy";

// #ifdef H5
import { installDragScroll } from "../../pet-house/source-connected/drag-scroll.mjs";
import { installLearningOrientation } from "./utils/learning-orientation";
import { installLearningControls } from "./utils/learning-controls";
// #endif

onLaunch(() => {
  discardLegacyIdentity();
  const top = hydrateSafeArea();
  // H5 / App WebView 页都写入变量，避免刘海/挖孔挡住内容
  // #ifdef H5
  installLearningOrientation();
  installLearningControls();
  installDragScroll(document);
  document.documentElement.style.setProperty("--app-status-bar", `${top}px`);
  // #endif
  // #ifdef APP-PLUS
  try {
    plus.screen.lockOrientation("portrait-primary");
    const doc = plus.webview.currentWebview?.() as unknown as {
      evalJS?: (code: string) => void;
    };
    doc?.evalJS?.(
      `document.documentElement.style.setProperty('--app-status-bar','${top}px');`,
    );
  } catch {
    /* ignore */
  }
  // #endif
  useSessionStore().hydrate();
  usePlayerStore().hydrate();
});
</script>

<style>
@import "../../packages/design-system/learning.css";
page {
  background: #f2f8f5;
  background-image: radial-gradient(620rpx 420rpx at 100% 0%, #fff3d5, transparent),
    linear-gradient(150deg, #dcf6ec, transparent 800rpx);
  color: #163744;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
  font-size: clamp(14px,28rpx,19px);
  font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
}

/* #ifdef H5 */
html, body, uni-page-body, .child-sheet { scrollbar-width: none; }
html::-webkit-scrollbar, body::-webkit-scrollbar, uni-page-body::-webkit-scrollbar,
.child-sheet::-webkit-scrollbar { display: none; width: 0; }
/* #endif */
/* #ifndef H5 */
page::-webkit-scrollbar, .child-sheet::-webkit-scrollbar { display: none; width: 0; }
/* #endif */
.page, .study { touch-action: pan-y pinch-zoom; }

button {
  margin: 0;
  padding: 0;
  line-height: 1.4;
}

button::after {
  border: none;
}

.page {
  min-height: 100vh;
  /* status-bar / safe-area 取较大者，避开摄像头与刘海 */
  padding-top: calc(
    24rpx + max(
      var(--status-bar-height, 0px),
      var(--app-status-bar, 0px),
      env(safe-area-inset-top, 0px)
    )
  );
  max-width: 860px;
  margin: 0 auto;
  padding-right: 28rpx;
  padding-bottom: calc(48rpx + env(safe-area-inset-bottom, 0px));
  padding-left: 28rpx;
  box-sizing: border-box;
}

/* 子页顶栏：左箭头 + 居中标题 */
.page-head {
  position: relative;
  display: flex;
  align-items: center;
  min-height: 72rpx;
  margin: 0 0 20rpx;
}

.page-back {
  position: relative;
  z-index: 1;
  width: 64rpx;
  height: 64rpx;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  padding-left: 8rpx;
  box-sizing: border-box;
}

.page-back::before {
  content: "";
  width: 20rpx;
  height: 20rpx;
  border-left: 5rpx solid #087b67;
  border-bottom: 5rpx solid #087b67;
  transform: rotate(45deg);
}

.page-back::after {
  border: none;
}

.page-title {
  position: absolute;
  left: 80rpx;
  right: 80rpx;
  text-align: center;
  font-size: 32rpx;
  font-weight: 800;
  color: #163744;
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
}

.ellipsis {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.card {
  background: #ffffff;
  border-radius: 32rpx;
  padding: 28rpx;
  margin-bottom: 20rpx;
  border: 1px solid #dbe9e5;
  box-shadow: 0 3px 0 rgba(30,89,77,.035), 0 8px 19px rgba(20,85,73,.055);
}

.kicker {
  color: #087b67;
  font-size: clamp(13px,24rpx,16px);
  font-weight: 700;
}

.muted {
  color: #6b7c8f;
  font-size: clamp(13px,24rpx,16px);
  line-height: 1.65;
}

.btn {
  background: #087b67;
  color: #ffffff;
  border-radius: 999rpx;
  height: 92rpx;
  line-height: 92rpx;
  font-size: clamp(15px,30rpx,19px);
  font-weight: 700;
  box-shadow: 0 10rpx 20rpx rgba(46, 176, 134, 0.28);
}

.btn[disabled] {
  background: #b7dccb;
  box-shadow: none;
  color: #ffffff;
}

.btn-line {
  margin-top: 16rpx;
  background: #ffffff;
  color: #086c58;
  border: 3rpx solid #c9e8da;
  box-shadow: none;
}

.field {
  height: clamp(44px,88rpx,54px);
  background: #fbfcfa;
  border-radius: 24rpx;
  padding: 0 24rpx;
  font-size: clamp(15px,30rpx,19px);
  margin-top: 16rpx;
  border: 1px solid #dbe9e5;
  box-sizing: border-box;
}

.tag {
  display: inline-flex;
  align-items: center;
  height: 44rpx;
  padding: 0 16rpx;
  border-radius: 999rpx;
  background: #fff3e4;
  color: #984d08;
  font-size: clamp(12px,22rpx,15px);
  font-weight: 700;
}

.tag.green {
  background: #e8f7f0;
  color: #086c58;
}

.chip {
  display: inline-flex;
  align-items: center;
  padding: 10rpx 18rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.8);
  border: 1px solid #dbe9e5;
  color: #4a5d73;
  font-size: clamp(12px,22rpx,15px);
  font-weight: 650;
}

.pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 120rpx;
  min-height: 40px;
  padding: 2px 22rpx;
  border-radius: 999rpx;
  border: 1px solid #dbe9e5;
  background: #fff;
  color: #163744;
  font-weight: 650;
  font-size: 26rpx;
}

.pill.active {
  background: #e8f7f0;
  border-color: #087b67;
  color: #086c58;
}

.progress {
  height: 16rpx;
  border-radius: 999rpx;
  background: #e8eef0;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #49c295, #087b67);
}

/* #ifdef H5 */
.learning-portrait-guard:not([hidden]) { position:fixed; inset:0; z-index:2147483647; background:#fcf8ef; color:#25493c; display:grid; place-content:center; gap:12px; text-align:center; padding:24px; font:16px/1.5 system-ui,sans-serif; }
.learning-portrait-guard strong {font-size:26px;}
.learning-portrait-paused, .learning-portrait-paused body {overflow:hidden;}
/* #endif */
.page .page-back, .room-page .page-back {width:44px; height:44px; border-radius:16px; justify-content:center; padding:0; background:white; border:1px solid #d5e2d7; }
.page .page-back::before, .room-page .page-back::before {width:9px; height:9px; border-width:0 0 2px 2px; border-color:#376747; transform:rotate(45deg); }
.page .btn, .study .btn {min-height:44px; height:auto; line-height:1.3; padding:10px 15px; box-sizing:border-box; display:flex; justify-content:center; align-items:center; background:#067b67; color:#fff; border-radius:16px; box-shadow:0 3px 0 #07594f; }
.page .btn-line, .study .btn-line {background:#fff; color:#095f52; border:1px solid #cbdccf; box-shadow:none;}
.page .btn[disabled], .study .btn[disabled] {color:#425c54; background:#e1ebe6; box-shadow:none;}
button:focus-visible, [role=button]:focus-visible {outline:3px solid #995b11; outline-offset:2px;}
.page .muted {color:#4f676f;}
.page .btn, .study .btn {max-width:100%; border-radius:14px; padding:11px 14px; font-size:clamp(15px,30rpx,19px);}
.page .btn:active:not([disabled]),.study .btn:active:not([disabled]) {box-shadow:none;}
.page .btn-line, .study .btn-line {border-color:#bfded2;}
.page .field {color:#153842; background:#f8fbfa; border-color:#ccdfd9;}
.page .card .card {box-shadow:none;}
/* #ifdef H5 */
uni-tabbar .uni-tabbar {box-shadow:0 -4px 20px rgba(26,83,69,.075);}
uni-tabbar .uni-tabbar__label {font-size:12px !important;font-weight:650;}
uni-tabbar .uni-tabbar__item[aria-selected="true"] .uni-tabbar__icon {background:#daf5ea;border-radius:12px;}
.page .field:focus-within {border-color:#067b67;box-shadow:0 0 0 3px #d8f1e8;}
/* #endif */
</style>
