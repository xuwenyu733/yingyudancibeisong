<template>
  <view ref="profileForm" class="page">
    <button v-if="fromParent" class="return-parent" @click="backParent">‹ 返回家长中心</button>
    <view class="intro">
      <view class="heading" role="heading" aria-level="1">先认识一下，未来的单词探险家</view>
      <text class="muted">家长可协助填写，学习计划以后也能调整</text>
    </view>

    <view class="card form">
      <view class="form-title">📋 创建学习档案</view>

      <!-- #ifdef H5 -->
      <view v-if="canRestore" class="first-transfer">
        <button class="btn btn-line" :disabled="locked || importing" @click="chooseArchive">{{ transfer ? '重新选择学习文件' : '从旧离线版导入学习记录' }}</button>
        <view v-if="lockedFile" class="device-fields">
          <input :key="'archive-key-'+credentialRevision" :disabled="importing" v-model="filePassword" class="field" password aria-label="迁移口令" placeholder="请输入迁移口令" maxlength="128" />
          <button class="btn" :disabled="importing || filePassword.length < 10" @click="unlockArchive">在本机解锁</button>
          <button class="btn btn-line" @click="clearTransfer">取消</button>
        </view>
        <template v-if="transfer">
          <text>{{ transfer.nickname }} · {{ transfer.grade }} 年级 · 已学 {{ transfer.count }} 词</text>
        <text class="muted">{{transfer.summary}}</text>
          <text class="hint">将用旧教材、目标、复习进度和错词创建第一个档案。积分、测验、小屋及未完成的练习仍在旧设备。</text>
          <text data-native-input-label="restore-name">家庭账号</text>
          <input id="restore-name" class="field" v-model.trim="importAccount" aria-label="家庭账号" maxlength="32" placeholder="接收档案的家庭账号" />
          <text data-native-input-label="restore-password">家庭密码</text>
          <input id="restore-password" class="field" :key="'archive-confirm-'+credentialRevision" :disabled="importing" v-model="importPassword" :password="true" aria-label="家庭密码" maxlength="128" placeholder="输入家庭密码确认" />
          <button class="btn" :disabled="importing || !importAccount || importPassword.length < 10" @click="restoreArchive">{{ importing ? '正在迁入…' : transfer.count ? '确认导入，开始学习' : '只迁入档案设置' }}</button>
          <button class="btn btn-line" :disabled="importing" @click="clearTransfer">取消导入</button>
        </template>
        <text v-if="transferMessage" role="status" class="form-error">{{ transferMessage }}</text>
      </view>
      <!-- #endif -->
      <template v-if="!transfer">
      <text class="label">选一个头像颜色</text>
      <view class="avatars">
        <button
          v-for="item in AVATAR_OPTIONS"
          :key="item.id"
          class="avatar" :disabled="locked"
          :class="{ active: avatarId === item.id }"
          :aria-label="nickname.trim() ? avatarLetter(nickname) + '，' + item.label : item.label.slice(0,2)"
          :aria-description="item.label"
          :aria-pressed="avatarId === item.id"
          :style="{ background: item.bg, borderColor: item.color }"
          @click="avatarId = item.id"
        >
          <view class="letter" :class="{ swatch: !nickname.trim() }" :style="{ background: item.color }">
            {{ nickname.trim() ? avatarLetter(nickname) : item.label.slice(0,2) }}
          </view>
          <text v-if="avatarId === item.id" class="tick">✓</text>
        </button>
      </view>

      <text class="hint avatar-help">头像显示昵称首字。头像颜色保存在本机，换设备可重新选择。</text>
      <text class="label" data-native-input-label="child-nickname">你的昵称</text>
      <input id="child-nickname" :focus="nameFocus" @blur="nameFocus=false" :disabled="locked" v-model="nickname" class="field" maxlength="32" aria-label="你的昵称" aria-describedby="child-nickname-help" :aria-invalid="!!nameError" placeholder="孩子昵称，例如小宇" />
      <text v-if="nameError" role="alert" class="form-error">{{nameError}}</text>
      <text id="child-nickname-help" class="hint">伙伴会这样称呼你</text>
      <text class="hint">用 1–12 个字的昵称就好，不用写真实姓名、电话或学校。</text>

      <text class="label">正在读哪个学段？</text>
      <view class="pills">
        <button class="pill" :disabled="locked" :class="{ active: stage === 'primary' }" :aria-pressed="stage === 'primary'" @click="setStage('primary')">小学</button>
        <button class="pill" :disabled="locked" :class="{ active: stage === 'junior' }" :aria-pressed="stage === 'junior'" @click="setStage('junior')">初中</button>
      </view>

      <text class="label">年级</text>
      <view class="pills wrap">
        <button
          v-for="(label, index) in gradeLabels"
          :key="label"
          class="pill" :disabled="locked"
          :class="{ active: gradeIndex === index }"
          :aria-pressed="gradeIndex === index"
          @click="gradeIndex = index"
        >
          {{ label }}
        </button>
      </view>

      <text class="label">学习词书</text>
      <view v-if="loadingBooks" class="field picker" role="status">正在读取教材…</view>
      <view v-else-if="bookError" class="form-error" role="alert">
        <text>{{ bookError }}</text>
        <button class="btn btn-line" @click="loadBooks">重试</button>
      </view>
      <view v-else-if="!gradeBooks.length" class="form-error" role="status">
        当前年级暂无可用教材，请核对年级或稍后刷新，昵称会保留。
        <button class="btn btn-line" @click="loadBooks">刷新教材</button>
      </view>
      <OptionPicker v-else label="学习教材" :disabled="locked" :range="volumeLabels" :value="volumeIndex" @change="onVolume">
        <view class="field picker">{{ volumeLabels[volumeIndex] || "当前年级暂无教材" }}</view>
      </OptionPicker>

      <text class="label">每天的新词目标</text>
      <view class="pills">
        <button
          v-for="goal in goals"
          :key="goal"
          class="pill" :disabled="locked"
          :class="{ active: dailyGoal === goal }"
          :aria-pressed="dailyGoal === goal"
          @click="dailyGoal = goal"
        >
          {{ goal }}词
        </button>
      </view>
      <OptionPicker label="自选新词数" :range="targetOptions" :value="dailyGoal-1" :disabled="locked" @change="dailyGoal=Number($event.detail.value)+1"><view class="field picker">自选每天 {{dailyGoal}} 个新词 ▾</view></OptionPicker>
      <button v-if="fromParent" class="btn btn-line" :disabled="locked" :aria-pressed="backAfter" @click="backAfter=!backAfter">{{backAfter?"建档后回到家长中心":"建档后去学习，点此改为返回家长中心"}}</button>
      <button class="pill pace-choice" :aria-pressed="paceWithReviews" :disabled="locked"
        :class="{active: paceWithReviews}" @click="paceWithReviews = !paceWithReviews">
        给复习留时间 · {{ paceWithReviews ? '已开启' : '已关闭' }}
      </button>
      <text class="hint">开启后，复习多时首页会少推荐新词。家长可随时调整开关和每日目标（1–30 词）。</text>
      <text v-if="submitError && nickname.trim()" class="form-error" role="alert">{{ submitError }}</text>

      <button class="btn submit" :disabled="loading || loadingBooks || !!bookError || !gradeBooks[volumeIndex]" @click="submit">
        {{ loading ? "保存中..." : retry ? "查询保存结果" : "创建档案，开始冒险" }}
      </button>
      </template>
    </view>

    <view v-if="!transfer" class="card pass">
      <image
        class="mascot" aria-hidden="true"
        src="/static/illustrations/child-create.png?v=20261110w"
        mode="aspectFit"
      />
      <view class="pass-card">
        <view class="pass-title">🏔 我的冒险通行证</view>
        <view class="pass-user">
          <view class="mini" :style="{ background: selectedAvatar.color }">
            {{ avatarLetter(nickname) }}
          </view>
          <view>
            <text class="name">{{ nickname || "小探险家" }}</text>
            <text class="muted">{{ passMeta }}</text>
          </view>
        </view>
        <view class="pass-meta">
          <text>目标 · 每天 {{ dailyGoal }} 词</text>
          <text>{{ selectedAvatar.label }}</text>
        </view>
      </view>
      <text class="motto">每个孩子，都有自己的成长节奏</text>
    </view>
  </view>
</template>

<script setup lang="ts">
import OptionPicker from "../../components/OptionPicker.vue";
import { formDefaults,nicknameIssue } from "../../utils/child-creation-request";
import { bookLabel, isStudyBook } from "../../utils/learning-copy";
import { computed, ref, watch, nextTick, onUnmounted } from "vue";
import { useFirstTransfer } from "../../utils/family-devices";
const { canRestore, lockedFile, filePassword, credentialRevision, unlockArchive, chooseArchive, choosingArchive, restoreArchive, clearTransfer, disposeTransfer,
  transfer, transferMessage, importAccount, importPassword, importing } = useFirstTransfer(() => {
    uni.switchTab({ url: "/pages/home/index" });
  });
onUnmounted(disposeTransfer);
import { onShow, onLoad } from "@dcloudio/uni-app";
import { createChild, fetchTextbooks } from "../../api";
import type { Textbook } from "../../types/api";
import { AVATAR_OPTIONS, avatarLetter } from "../../utils/avatar";
import { errorMessage, gradeLabel } from "../../utils/format";
import { captureLearningSession, learningSessionIsCurrent } from "../../utils/learning-session";
// #ifdef H5
import { useH5InputLabels } from "../../utils/h5-input-labels";
const profileForm = ref<unknown>(null);
useH5InputLabels(profileForm,['child-nickname','restore-name','restore-password']);
// #endif

const goals = [5,10,15,20];
const targetOptions=Array.from({length:30},(_,i)=>(i+1)+' 词');
const backAfter=ref(false);
const nameFocus=ref(false);
const preferred=new Map<string,{grade:number;book:string}>();
function backParent() { uni.switchTab({ url: "/pages/parent/index" }); }
const fromParent = ref(false);
onLoad(query => { fromParent.value = query?.from === "parent"; });
const defaults=formDefaults(key=>uni.getStorageSync(key),AVATAR_OPTIONS);
const stage = ref<"primary" | "junior">(defaults.stage);
const primaryGrades = ["一年级", "二年级", "三年级", "四年级", "五年级", "六年级"];
const juniorGrades = ["七年级", "八年级", "九年级"];
const gradeLabels = computed(() => (stage.value === "junior" ? juniorGrades : primaryGrades));
const gradeIndex = ref(stage.value === "junior" ? 0 : 2);
const volumeIndex = ref(0);
const nickname = ref("");
const nameError=ref("");
watch(nickname,value=>{
  if(nameError.value || Array.from(value.trim()).length>12)nameError.value=nicknameIssue(value);
});
const avatarId = ref(defaults.avatarId);
const dailyGoal = ref(10);
const paceWithReviews = ref(true);
const loading = ref(false);
const retry = ref(false);
const locked = computed(() => loading.value || retry.value);
const owner = captureLearningSession();
const submitError = ref("");
let bookRequest = 0;
const loadingBooks = ref(true);
const bookError = ref("");
onUnmounted(() => { bookRequest++; });
const books = ref<Textbook[]>([]);

const selectedAvatar = computed(
  () => AVATAR_OPTIONS.find((item) => item.id === avatarId.value) || AVATAR_OPTIONS[0],
);
const gradeValue = computed(() =>
  stage.value === "junior" ? gradeIndex.value + 7 : gradeIndex.value + 1,
);
const gradeBooks = computed(() => books.value.filter((item) => item.grade === gradeValue.value && isStudyBook(item)));
const volumeLabels = computed(() =>
  gradeBooks.value.map((item) => bookLabel(item)),
);
const passMeta = computed(() => {
  const book = gradeBooks.value[volumeIndex.value];
  return book ? `${gradeLabel(book.grade)} · ${book.volume}` : gradeLabels.value[gradeIndex.value];
});

watch(stage,(value)=>{
  const next=preferred.get(value)
  gradeIndex.value=next?.grade??(value==='junior'?0:2)
})
watch(gradeIndex,()=>{
  const selected=preferred.get(stage.value)?.book
  volumeIndex.value=Math.max(0,gradeBooks.value.findIndex(book=>book.id===selected))
})

function setStage(next: "primary" | "junior") {
  preferred.set(stage.value,{grade:gradeIndex.value,book:gradeBooks.value[volumeIndex.value]?.id||''})
  stage.value = next;
  try { uni.setStorageSync("wq_stage", next); } catch { /* The form remains usable. */ }
}

function onVolume(event: { detail: { value: string | number } }) {
  volumeIndex.value = Number(event.detail.value);
}

async function submit() {
  if (loading.value || importing.value || transfer.value || loadingBooks.value || bookError.value) return;
  if (!learningSessionIsCurrent(owner)) { submitError.value = '账号已切换，请重新进入建档页。'; return; }
  submitError.value = "";
  const name = nickname.value.trim();
  nameError.value=nicknameIssue(name);
  if (nameError.value) {
    nameFocus.value=false;
    await nextTick();nameFocus.value=true;
    // #ifdef H5
    document.querySelector<HTMLInputElement>('#child-nickname input')?.focus();
    // #endif
    return;
  }
  const book = gradeBooks.value[volumeIndex.value];
  if (!book) {
    submitError.value = "请选择教材册别";
    return;
  }
  loading.value = true;
  const selectedAvatar = avatarId.value, selectedStage = stage.value;
  try {
    const child = await createChild({
      nickname: name,
      grade: gradeValue.value,
      textbookId: book?.id,
      newWordsPerDay: dailyGoal.value,
      paceWithReviews: paceWithReviews.value,
    });
    try {
      uni.setStorageSync("wq_avatar_id", selectedAvatar);
      uni.setStorageSync("wq_avatar_"+child.id, selectedAvatar);
      uni.setStorageSync("wq_stage", selectedStage);
    } catch { /* Optional preferences must not trigger a second creation. */ }
    if(child.checkPacing)await new Promise<void>(ok=>uni.showModal({title:'已找回原档案',content:'原来的复习安排保持不变，请到家长中心核对。',showCancel:false,complete:()=>ok()}));
    if(fromParent.value&&backAfter.value)backParent();else uni.switchTab({ url: "/pages/home/index" });
  } catch (error) {
    const status = (error as {status?:number})?.status;
    retry.value = learningSessionIsCurrent(owner) && (!status || status >= 500 || status === 408);
    submitError.value = retry.value ? '没收到保存结果。联网后用原编号核对，若还未保存将完成建档，不会重复创建。' : errorMessage(error);
  } finally {
    loading.value = false;
  }
}

async function loadBooks() {
  const serial = ++bookRequest;
  loadingBooks.value = true;
  bookError.value = "";
  try {
    const result = await fetchTextbooks();
    if (serial !== bookRequest) return;
    const selected = gradeBooks.value[volumeIndex.value]?.id;
    books.value = result.items;
    volumeIndex.value = Math.max(0, gradeBooks.value.findIndex(item => item.id === selected));
  } catch (error) {
    if (serial === bookRequest) bookError.value = "教材暂时没读到。" + errorMessage(error);
  } finally {
    if (serial === bookRequest) loadingBooks.value = false;
  }
}
onShow(() => {
  if (!locked.value && !choosingArchive() && !transfer.value) void loadBooks();
});
</script>

<style scoped>
.first-transfer {display:grid; gap:16rpx; min-width:0; padding:8rpx 0 24rpx; overflow-wrap:anywhere}
.first-transfer .btn {width:100%; min-height:44px; height:auto; white-space:normal}
.return-parent {margin:0 0 12px; width:fit-content; padding:9px 16px; min-height:44px; background:#eff6ec;color:#255c49;border-radius:15px;font-size:15px;}
.form-error { display:block; margin-top:14px; color:#9c3030; font-size:14px; }
.avatars .avatar, .pills .pill { margin:0; }
.avatars .avatar::after, .pills .pill::after { border:0; }
.intro {
  margin-bottom: 16rpx;
}

.heading {
  font-size: 40rpx;
  font-weight: 800;
  line-height: 1.35;
}

.form-title {
  font-size: 32rpx;
  font-weight: 800;
  margin-bottom: 8rpx;
}

.label {
  display: block;
  margin-top: 28rpx;
  font-weight: 750;
  font-size: 28rpx;
}

.hint {
  display: block;
  margin-top: 10rpx;
  color: #6b7c8f;
  font-size: 22rpx;
}

.avatars {
  display: flex;
  gap: 16rpx;
  margin-top: 16rpx;
}

.avatar {
  position: relative;
  width: 108rpx;
  height: 108rpx;
  border-radius: 50%;
  border: 4rpx solid transparent;
  display: flex;
  align-items: center;
  justify-content: center;
}

.avatar.active {
  box-shadow: 0 0 0 6rpx rgba(46, 176, 134, 0.16);
}

.letter,
.mini {
  width: 84rpx;
  height: 84rpx;
  border-radius: 50%;
  color: #fff;
  font-size: 34rpx;
  font-weight: 800;
  display: flex;
  align-items: center;
  justify-content: center;
}

.mini {
  width: 64rpx;
  height: 64rpx;
  font-size: 28rpx;
  flex-shrink: 0;
}

.avatars .avatar {overflow:visible;}
.tick {
  position: absolute;
  right: -2px;
  bottom: -2px;
  width: 19px;
  height: 19px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 2px solid #fff;
  border-radius: 50%;
  background: #075e4e;
  color: #fff;
  font-size: 12px;
  font-weight: 800;
  line-height: 1;
}

.pills {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 16rpx;
}

.picker {
  display: flex;
  align-items: center;
  color: #1d3557;
}

.submit {
  margin-top: 32rpx;
}

.pass {
  text-align: center;
  background: #ffffff;
}

.mascot {
  display: block;
  width: 100%;
  height: 280rpx;
  margin: 0 auto 8rpx;
  border-radius: 24rpx;
  background: #ffffff;
}

.pass-card {
  margin-top: 8rpx;
  padding: 24rpx;
  border-radius: 24rpx;
  background: #fff8e8;
  border: 2rpx solid #f0e2c8;
  text-align: left;
}

.pass-title {
  font-weight: 800;
  margin-bottom: 16rpx;
}

.pass-user {
  display: flex;
  gap: 16rpx;
  align-items: center;
}

.name {
  display: block;
  font-weight: 800;
}

.pass-meta {
  display: flex;
  justify-content: space-between;
  margin-top: 18rpx;
  color: #485e69;
  font-size: 13px;
}

.motto {
  display: inline-block;
  margin-top: 20rpx;
  padding: 12rpx 22rpx;
  border-radius: 999rpx;
  background: rgba(46, 176, 134, 0.12);
  color: #075e4e;
  font-weight: 700;
  font-size: 12px;
}
.intro .heading {font-size:clamp(20px,5.3vw,31px);}
.form-title {font-size:clamp(18px,4.6vw,23px);color:#0d6554;}
.form .label {font-size:clamp(15px,3.8vw,19px);margin-top:15px;margin-bottom:6px;}
.form .field {margin-top:5px;}
.form .picker {min-height:46px;height:auto;line-height:1.4;display:flex;align-items:center;padding-block:9px;}
.form .hint {font-size:clamp(12px,3vw,15px);color:#506970;}
.form .pill {min-width:0;flex:1;padding:6px;border-radius:13px;min-height:44px;font-size:14px;}
.form .wrap {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;}
.form .pill.active {background:#077560;color:#fff;}
.form .pace-choice { margin:10px 0 0; width:100%; flex:none; }
.pass {background:linear-gradient(130deg,#e0f7ed,#fff7d8);border-color:#c7e2d8;}
.pass .mascot {mix-blend-mode:multiply;}
.pass-card {background:#fffaf0;border:2px dashed #dda752;box-shadow:0 5px 0 #f2dfbb;}
.avatar .letter.swatch {font-size:14px;white-space:nowrap;line-height:1.2;}
.avatars {gap:clamp(8px,2.7vw,18px);}
.avatars .avatar {width:clamp(50px,14vw,72px);height:clamp(50px,14vw,72px);padding:0;}
.avatars .letter {width:81%;height:81%;font-size:clamp(18px,4.6vw,24px);}
.avatar-help {display:block;font-size:13px;color:#516568;margin-top:10px;}
</style>
