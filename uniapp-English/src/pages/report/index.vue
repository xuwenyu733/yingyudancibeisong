<template>
  <view class="page">
    <view class="page-head">
      <button class="page-back" aria-label="返回" @click="goBack" />
      <text class="page-title" role="heading" aria-level="1">学习周报</text>
    </view>

    <view v-if="loading" class="card muted" role="status">正在加载学习周报…</view>
    <view v-else-if="loadError" class="card">
      <text class="muted" role="alert">{{ loadError }}</text>
      <button class="btn btn-line" @click="load">重新加载周报</button>
    </view>

    <view v-else-if="report" class="card weekly">
      <text class="kicker">近 7 天</text>
      <view class="heading" role="heading" aria-level="1">{{ title }}</view>
      <view class="snapshot-note muted" role="status">
        <text>{{ checking ? '正在核对最新周报…' : stale ? '暂时无法更新，已暂停生成海报。以下记录截至 ' + checkedAt : '最后核对 ' + checkedAt }}</text>
        <button class="btn btn-line" :disabled="checking || making" @click="refreshReport">刷新周报</button>
      </view>
      <view class="stats">
        <view>
          <view class="num">{{ report?.studiedCount || 0 }}</view>
          <text class="muted">词次</text>
        </view>
        <view>
          <view class="num">{{ weeklyAccuracy(report) }}</view>
          <text class="muted">正确率</text>
        </view>
        <view>
          <view class="num">{{ report?.streak || 0 }}</view>
          <text class="muted">连续天数</text>
        </view>
      </view>
      <view v-if="report && !report.studiedCount" class="empty-week">
        {{ report.assessmentOnlyDays ? '已完成记忆小测，普通练习为 0 词次。' : report.contextEvidence?.length ? '已参加小屋英语任务，普通练习为 0 词次。' : '近 7 天暂无普通练习词次。' }}
        记忆小测和小屋任务单独统计。
      </view>
      <view v-else class="chart">
        <view v-for="item in report?.daily || []" :key="item.date" class="chart-col">
          <text class="bar-count">{{ item.count }}</text>
          <view class="chart-bar" :style="{ height: barHeight(item.count) }" />
          <text class="day">{{ item.date.slice(5) }}</text>
        </view>
      </view>
      <view class="muted poster-note">分享版只展示练习量和天数。家庭版含昵称、正确率和错词，请留给家人查看。</view>
      <view class="poster-options">
        <button id="make-public-poster" class="btn" :disabled="making || savingPoster" @click="makePoster(false)">生成分享海报</button>
        <button id="make-family-poster" class="btn btn-line" :disabled="making || savingPoster" @click="makePoster(true)">生成家庭海报</button>
      </view>
      <view v-if="making" role="status">正在生成海报…</view>
      <view v-if="posterError" class="poster-error" role="alert">{{ posterError }}</view>
    </view>
    <view v-if="posterPath" id="weekly-poster-preview" class="card preview" tabindex="-1" aria-label="海报预览">
      <view class="preview-head">
        <view class="heading" role="heading" aria-level="2">{{familyPoster?'家庭海报':'分享海报'}}</view>
        <button class="btn btn-line" @click="dismissPoster">收起海报</button>
        <button class="btn" :disabled="checking || stale || savingPoster" @click="savePoster">{{ savingPoster ? '正在保存…' : '保存海报' }}</button>
      </view>
      <text class="muted">{{ familyPoster ? '家庭版含昵称和练习记录，请妥善保管。' : '分享版已隐藏昵称、正确率和错词。' }}保存后不会自动分享。</text>
      <image class="poster" :src="posterPath" :alt="familyPoster ? title : '单词成长周记'" mode="widthFix" @click="preview" />
      <!-- #ifdef MP-WEIXIN -->
      <button v-if="!familyPoster && !checking && !stale" class="btn btn-line" open-type="share">分享给好友</button>
      <!-- #endif -->
    </view>

    <LearningEvidence v-if="report" :report="report" />
    <view v-if="report" class="card">
      <view class="heading" role="heading" aria-level="1">近 7 天答错的词</view>
      <text v-if="!report.wrongTop.length" class="muted">{{ report.wrongWordCount ? '本期有错词，暂时无法展示词条。' : report.studiedCount ? '近 7 天的普通练习没有答错的词。' : '暂无普通练习错词。' }}</text>
      <text v-else class="muted">
        {{ report.wrongWordCount != null && report.wrongWordCount >= report.wrongTop.length ? '普通练习共答错 ' + report.wrongWordCount + ' 个词条。' : '' }}
        按答错次数列出{{ report.wrongWordCount != null && report.wrongWordCount > report.wrongTop.length ? '前' : '以下' }} {{ report.wrongTop.length }} 个，本页可直接练 {{ wrongSelection.length }} 个。
      </text>
      <view v-for="(word, index) in report.wrongTop" :key="index" class="weak">
        <text>{{ word.spelling }} · {{ word.meaning }}{{ weeklyWordNote(word) }}</text>
        <text class="count">答错 {{ word.wrongCount }} 次</text>
      </view>
      <text class="muted">在「今日冒险」里点「复习学过的单词」，还可以查看当前错词本。</text>
      <button v-if="wrongSelection.length" class="btn" :disabled="stale || checking" @click="reviewWeekly">先练这 {{ wrongSelection.length }} 个错词</button>
    </view>

    <canvas
      :key="posterVersion"
      canvas-id="weeklyPoster"
      class="hidden-canvas"
      :style="{ width: '600px', height: '900px' }"
    />
  </view>
</template>

<script setup lang="ts">
import { posterSaveFailure, weeklyAccuracy, weeklyWordNote } from '../../utils/weekly-poster';
import LearningEvidence from '../../components/LearningEvidence.vue';
import { computed, nextTick, ref } from "vue";
import { onHide, onShareAppMessage, onShow, onUnload } from "@dcloudio/uni-app";
import { useWeeklySnapshot } from "../../utils/weekly-snapshot";
import type { WeeklyReport } from "../../types/api";
import { ensureLogin } from "../../utils/auth";
import { drawWeeklyPoster } from "../../utils/poster";
import { useGuardianPage } from "../../utils/use-guardian-page";

import { rememberWordSelection } from "../../utils/practice-storage"
const report = ref<WeeklyReport | null>(null);
const posterPath = ref("");
const familyPoster = ref(false);
const posterVersion = ref(0);
const making = ref(false);
const savingPoster = ref(false);
let saveTurn = 0;
const posterError = ref("");
const snapshot = useWeeklySnapshot(report, removePoster);
function removePoster() {
  // The platform preview and hidden drawing surface may survive v-if removal.
  saveTurn++;
  savingPoster.value=false;
  posterVersion.value++;
  // #ifdef H5
  if (posterPath.value) uni.closePreviewImage({ fail: () => { /* Already closed. */ } });
  // #endif
  posterPath.value='';
  posterError.value='';
}
async function dismissPoster() {
  const profile=scope.start();
  if (!profile) return;
  const family=familyPoster.value;
  removePoster();
  // #ifdef H5
  await nextTick();
  if(scope.current(profile)){
    const trigger=document.getElementById(family ? 'make-family-poster' : 'make-public-poster');
    if(trigger){trigger.tabIndex=0;trigger.focus();}
  }
  // #endif
}
const { checkedAt, stale, checking } = snapshot;
let exportTimer: ReturnType<typeof setTimeout> | undefined;
let exportNumber = 0;

function stopExport() {
  exportNumber++;
  clearTimeout(exportTimer);
  making.value = false;
}

const title = computed(() =>
  report.value?.child ? `${report.value.child.nickname}的学习周报` : "学习周报",
);
const maxCount = computed(() =>
  Math.max(1, ...(report.value?.daily.map((item) => item.count) || [1])),
);

function barHeight(count: number) {
  return `${count ? Math.max(6, Math.round((count / maxCount.value) * 160)) : 0}rpx`;
}

function goBack() {
  const pages = getCurrentPages();
  if (pages.length > 1) {
    uni.navigateBack();
    return;
  }
  uni.switchTab({ url: "/pages/home/index" });
}

const wrongSelection=computed(()=>report.value?.wrongTop.flatMap(item=>!item.retired && !item.revised && item.id?[item.id]:[]).slice(0,20)??[])
function reviewWeekly(){
  const owner=scope.start()
  if(!owner || stale.value || checking.value || !wrongSelection.value.length || report.value?.child?.id!==owner.childId)return
  try{
    const selection=rememberWordSelection(wrongSelection.value)
    uni.navigateTo({url:'/pages/study/play?mode=review&selection='+encodeURIComponent(selection)})
  }catch{posterError.value='暂时不能打开，请检查存储后重试。'}
}
async function makePoster(familyOnly = false) {
  const profile = scope.start();
  if (!profile || !report.value || making.value || savingPoster.value) return;
  posterError.value = "";
  if (posterPath.value) removePoster();
  familyPoster.value = familyOnly;
  making.value = true;
  if (!await snapshot.refresh(profile.childId, () => scope.current(profile)) || !scope.current(profile)) {
    if (scope.current(profile)) making.value = false;
    return;
  }
  await nextTick();
  if (!scope.current(profile)) return;
  const generation = ++exportNumber;
  const live = () => scope.current(profile) && generation === exportNumber;
  function fail() {
    if (!live()) return;
    stopExport();
    posterVersion.value++;
    posterError.value = "海报暂时没生成，请再试一次。周报仍然可以查看。";
  }
  async function done(path: string) {
    if (!live()) return;
    if (!path || path === "data:,") return fail();
    // #ifdef H5
    if(import.meta.env.VITE_PAIRED_LAN==='1'||localPosterSaver()) {
      if (!/^data:image\/png;base64,/i.test(path)) {
        try {
          const picture=await new Promise<HTMLImageElement>((ok,no)=>{
            const image=new Image()
            image.onload=()=>ok(image)
            image.onerror=no
            image.src=path
          })
          if(!live())return
          const canvas=document.createElement('canvas')
          canvas.width=picture.naturalWidth;canvas.height=picture.naturalHeight
          const renderer=canvas.getContext('2d')
          if(!renderer)throw Error()
          renderer.drawImage(picture,0,0)
          path=canvas.toDataURL('image/png')
        } catch { fail();return }
      }
      if(!/^data:image\/png;base64,/i.test(path) || path.length>2200000){fail();return}
    }
    // #endif
    if (!live()) return;
    clearTimeout(exportTimer);
    posterPath.value = path;
    await nextTick();
    if (!live()) return;
    stopExport();
    // #ifdef H5
    const panel = document.getElementById("weekly-poster-preview");
    panel?.focus({ preventScroll: true });
    panel?.scrollIntoView({ block: "start" });
    // #endif
    // #ifndef H5
    uni.pageScrollTo({ selector: "#weekly-poster-preview", duration: 0 });
    // #endif
  }
  exportTimer = setTimeout(fail, 8000);
  try {
    const ctx = uni.createCanvasContext("weeklyPoster");
    drawWeeklyPoster(ctx, { familyOnly, title: title.value, report: report.value });
    ctx.draw(false, () => {
      if (!live()) return;
      try {
        uni.canvasToTempFilePath({
          canvasId: "weeklyPoster",
          width: 600,
          height: 900,
          destWidth: 600,
          destHeight: 900,
          success: (res) => { void done(res.tempFilePath); },
          fail,
        });
      } catch { fail(); }
    });
  } catch { fail(); }
}

// #ifdef H5
function localPosterSaver() {
  if (!['https://appassets.androidplatform.net','http://127.0.0.1:39862'].includes(location.origin)) return;
  const native=(window as Window & {DevicePhotos?:{savePoster?:(url:string)=>Promise<string>|boolean}}).DevicePhotos;
  if (typeof native?.savePoster==='function')return (path:string)=>native.savePoster!(path);
  return undefined;
}
// #endif

function preview() {
  if (!scope.start() || !posterPath.value || stale.value || checking.value) return;
  uni.previewImage({ urls: [posterPath.value] });
}

function savePoster() {
  const profile = scope.start();
  if (!profile || !posterPath.value || stale.value || checking.value || savingPoster.value) return;
  posterError.value = '';
  // #ifdef H5
  const native=localPosterSaver();
  if(native) {
    const snapshotPath=posterPath.value, attempt=++saveTurn;
    savingPoster.value=true;
    void Promise.resolve().then<string | boolean>(()=>native(snapshotPath)).catch(()=>false).then(status=>{
      if(attempt!==saveTurn)return;
      savingPoster.value=false;
      if(!scope.current(profile)||posterPath.value!==snapshotPath)return;
      if(status==='cancel')return;
      if(status==='saved'){uni.showToast({title:'系统已完成导出',icon:'success'});return;}
      if(status!==true)posterError.value='海报未能导出，可以点开预览或重新保存。';
    });
    return;
  }
  const link = document.createElement("a");
  link.download = (familyPoster.value ? '家庭学习周报' : '单词成长周记')+'-'+(report.value?.period.start||'')+'-'+(report.value?.period.end||'')+'.png';
  link.href = posterPath.value;
  try {
    document.body.append(link);
    link.click();
    if(import.meta.env.VITE_PAIRED_LAN==='1')posterError.value='请在系统中确认保存或分享。若没有打开窗口，可点海报预览后长按保存。';
  } catch {
    posterError.value='下载未开始，可以点开预览后长按保存。';
  } finally { link.remove(); }
  // #endif
  // #ifndef H5
  const path=posterPath.value, turn=++saveTurn;
  savingPoster.value=true;
  function finish(success:boolean,reason?:unknown){
    if(saveTurn!==turn||!savingPoster.value)return;
    savingPoster.value=false;
    if(!scope.current(profile!)||posterPath.value!==path)return;
    if(success){uni.showToast({title:"已保存",icon:"success"});return;}
    switch(posterSaveFailure(reason)){
      case 'cancel': return;
      case 'permission':
        uni.showModal({title:"需要相册权限",content:"请在设置里允许保存到相册后重试。",showCancel:false});
        return;
      case 'space': posterError.value='手机空间不足，请腾出空间后再试。';return;
      case 'file': posterError.value='海报临时文件已失效，请重新生成海报。';return;
      default: posterError.value='保存未完成，请重试或点开预览保存。';
    }
  }
  try {
    uni.saveImageToPhotosAlbum({filePath:path,success:()=>finish(true),fail:reason=>finish(false,reason)});
  } catch(error){finish(false,error);}
  // #endif
}

onShareAppMessage(() => scope.start() && !stale.value && !checking.value && posterPath.value && !familyPoster.value ? {
  title: '我的单词成长周记',
  path: "/pages/home/index",
  imageUrl: posterPath.value,
} : { title: "单词闯关", path: "/pages/home/index", imageUrl: '/static/illustrations/xiaoyu-avatar-sq.png' });

const scope = useGuardianPage(() => {
  snapshot.clear();
  stopExport();
  posterPath.value = "";
  posterError.value = "";
}, async (_, profile) => {
  await snapshot.refresh(profile.childId, () => scope.current(profile), true);
}, profile => { if (!making.value) void snapshot.refresh(profile.childId, () => scope.current(profile)); });
const { loading, loadError, load } = scope;
function refreshReport() {
  const profile=scope.start();
  if (profile && !making.value) void snapshot.refresh(profile.childId, () => scope.current(profile));
}
onShow(() => { if (ensureLogin()) scope.show(); });
onHide(scope.hide);
onUnload(scope.hide);
</script>

<style scoped>
.snapshot-note {display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin:8px 0;font-size:13px}
.snapshot-note .btn {width:auto;margin:0;min-height:44px;padding:7px 12px;height:auto;font-size:14px}
.poster-options { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(160px,100%),1fr)); gap:10px; }
.poster-options .btn { margin:0; width:100%; min-height:46px; font-size:16px; }
.poster-note { margin:20px 0 12px; font-size:14px; line-height:1.6; }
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

.weak {gap:12px;align-items:center;}
.weak > :first-child {min-width:0;overflow-wrap:anywhere;word-break:break-word;}
.weak .count {flex:none;white-space:nowrap;color:#9a4911;}
.poster-error {color:#973611;margin-top:10px;}
.preview {scroll-margin-top:12px;}
.preview-head {display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:8px;}
.preview-head .heading {margin:0;}
.preview-head .btn {min-height:44px;white-space:nowrap;}
@media(max-width:480px){.preview-head > :first-child {flex-basis:100%;}.preview-head .btn{flex:1;min-width:0;padding:8px 6px;font-size:15px;}}
.preview-head .btn {width:auto;min-width:96px;margin:0;}
.preview .poster {
  display: block;
  margin: 12px auto 0;
  max-width: 400px;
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
.chart-bar {width:clamp(16px,4.5vw,30px);background:linear-gradient(#38b895,#087d66);border-radius:7px 7px 2px 2px;}
.weekly {background:linear-gradient(145deg,#e4f7f1,white 60%);border-color:#c9e4da;}
.stats .num {color:#095c50;font-size:clamp(21px,5.5vw,32px);}

.weekly .heading {font-size:clamp(21px,5.3vw,32px);}
.weekly .stats {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;}
.stats > view {min-width:0;background:#ffffffcf;padding:12px 4px;border:1px solid #d7e8e1;border-radius:13px;text-align:center;}
.chart {gap:3px;height:auto;min-height:120px;padding:12px 0 4px;}
.chart-col {min-width:0;}
.bar-count {color:#15544a;font-size:12px;font-weight:700;}
.day {font-size:clamp(10px,2.6vw,14px);color:#4c646b;white-space:nowrap;}
.empty-week {margin:16px 0 20px;line-height:1.65;color:#48616a;font-size:14px;}
</style>
