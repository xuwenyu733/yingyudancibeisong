<script setup lang="ts">
import { bookLabel, isStudyBook } from '../utils/learning-copy'
import { formDefaults, nicknameIssue, nicknameInitial } from '../utils/child-creation-request'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useFirstTransfer } from '../utils/family-devices'
import { useRoute, useRouter } from 'vue-router'
import { createChild, fetchTextbooks } from '../api'
import type { Textbook } from '../types/api'
import { AVATAR_OPTIONS, avatarDataUrl } from '../utils/avatar'
import { errorMessage, gradeLabel } from '../utils/format'
import { captureLearningSession, learningSessionIsCurrent } from '../utils/learning-session'

const goals = [5, 10, 15, 20]
const backAfter=ref(false)
const preferred=new Map<string,{grade:number;book:string}>()
const nickname = ref('')
const nameError = ref('')
watch(nickname,value=>{
  if(nameError.value || Array.from(value.trim()).length>12)nameError.value=nicknameIssue(value)
})
const defaults=formDefaults(key=>localStorage.getItem(key),AVATAR_OPTIONS)
const stage = ref<'primary' | 'junior'>(defaults.stage)
const grade = ref(stage.value === 'junior' ? 7 : 3)
const textbookId = ref('')
const avatarId = ref(defaults.avatarId)
const dailyGoal = ref(10)
const paceWithReviews = ref(true)
const books = ref<Textbook[]>([])
const loadingBooks = ref(true)
const bookError = ref('')
const loading = ref(false)
const retry = ref(false)
const locked = computed(() => loading.value || retry.value)
const owner = captureLearningSession()
const errorText = ref('')
const router = useRouter()
const route = useRoute()
const { canRestore, lockedFile, filePassword, credentialRevision, unlockArchive, chooseArchive, restoreArchive, clearTransfer, disposeTransfer,
  transfer, transferMessage, importAccount, importPassword, importing } = useFirstTransfer(() => {
    void router.replace(afterCreate())
  })
onUnmounted(disposeTransfer)

function afterCreate() {
  if(backAfter.value&&route.query.from==='parent')return '/parent'
  const design = route.query.design
  return typeof design === 'string' && /^(?:\d{4}|s[0-9a-f]{24})$/.test(design)
    ? { path: '/partner', query: { design } } : '/home'
}

const primaryGrades = [1, 2, 3, 4, 5, 6]
const juniorGrades = [7, 8, 9]
const gradeOptions = computed(() => (stage.value === 'junior' ? juniorGrades : primaryGrades))
const gradeBooks = computed(() => books.value.filter((item) => item.grade === grade.value && isStudyBook(item)))
const selectedAvatar = computed(
  () => AVATAR_OPTIONS.find((item) => item.id === avatarId.value) || AVATAR_OPTIONS[0],
)
const avatarPreview = computed(() => avatarDataUrl(selectedAvatar.value, nickname.value || '词'))
const volumeText = computed(() => {
  const book = gradeBooks.value.find((item) => item.id === textbookId.value)
  return book ? `${gradeLabel(book.grade)} · ${book.volume}` : gradeLabel(grade.value)
})

watch(stage, (value,prior) => {
  preferred.set(prior,{grade:grade.value,book:textbookId.value})
  const restored=preferred.get(value)
  grade.value=restored?.grade ?? (value === 'junior' ? 7 : 3)
})

watch(grade, () => {
  const selected=preferred.get(stage.value)?.book
  textbookId.value = gradeBooks.value.find(item=>item.id===selected)?.id|| gradeBooks.value[0]?.id || ''
})

async function submit() {
  if (loading.value || importing.value || transfer.value || loadingBooks.value || bookError.value) return
  if (!learningSessionIsCurrent(owner)) { errorText.value = '账号已切换，请重新进入建档页。'; return }
  const name = nickname.value.trim()
  nameError.value=nicknameIssue(name)
  if (nameError.value) {
    errorText.value = ''
    document.getElementById('child-nickname')?.focus()
    return
  }
  if (!textbookId.value || !gradeBooks.value.some(book=>book.id===textbookId.value)) {
    errorText.value = '请选择教材册别'
    return
  }
  loading.value = true
  const selectedAvatar = avatarId.value, selectedStage = stage.value
  errorText.value = ''
  try {
    const child = await createChild({
      nickname: name,
      grade: grade.value,
      textbookId: textbookId.value || undefined,
      newWordsPerDay: dailyGoal.value,
      paceWithReviews: paceWithReviews.value,
    })
    try {
      localStorage.setItem('wq_avatar_id:' + child.id, selectedAvatar)
      localStorage.setItem('wq_stage', selectedStage)
    } catch { /* Optional preferences must not trigger a second creation. */ }
    if(child.checkPacing)window.alert('已找回原档案。原来的复习安排保持不变，请到家长中心核对。')
    retry.value = false
    await router.replace(afterCreate())
  } catch (error) {
    const status = (error as {status?:number})?.status
    retry.value = learningSessionIsCurrent(owner) && (!status || status >= 500 || status === 408)
    errorText.value = retry.value ? '没收到保存结果。联网后用原编号核对，若还未保存将完成建档，不会重复创建。' : errorMessage(error)
  } finally {
    loading.value = false
  }
}

async function loadBooks() {
  loadingBooks.value = true
  bookError.value = ''
  try {
    books.value = (await fetchTextbooks()).items
    if (!gradeOptions.value.includes(grade.value)) grade.value = gradeOptions.value[0]
    textbookId.value = gradeBooks.value[0]?.id || ''
  } catch (error) {
    bookError.value = errorMessage(error)
  } finally {
    loadingBooks.value = false
  }
}
onMounted(() => {
  void loadBooks()
})
</script>

<template>
  <section class="page page-wide create">
    <div class="intro">
      <router-link v-if="route.query.from === 'parent'" class="pill" to="/parent">‹ 返回家长中心</router-link>
      <h1>先认识一下，未来的单词探险家</h1>
      <p class="muted">选好年级和词书，今天就能开始练习。</p>
    </div>

    <div class="layout">
      <div class="card form">
        <div class="form-title">
          <span class="badge">📋</span>
          <h2>创建学习档案</h2>
        </div>

        <div v-if="canRestore" class="first-transfer">
          <button class="btn line" type="button" :disabled="locked || importing" @click="chooseArchive">{{ transfer ? '重新选择学习文件' : '从旧离线版导入学习记录' }}</button>
          <div v-if="lockedFile" class="device-fields">
            <input :key="'archive-key-'+credentialRevision" :disabled="importing" v-model="filePassword" class="field" type="password" autocomplete="off" aria-label="迁移口令" placeholder="请输入迁移口令" maxlength="128" />
            <button type="button" class="btn" :disabled="importing || filePassword.length < 10" @click="unlockArchive">在本机解锁</button>
            <button type="button" class="btn line" @click="clearTransfer">取消</button>
          </div>
          <form v-if="transfer" @submit.prevent="restoreArchive">
            <strong>{{ transfer.nickname }} · {{ transfer.grade }} 年级 · 已学 {{ transfer.count }} 词</strong>
        <span class="muted">{{transfer.summary}}</span>
            <p class="hint">将用旧教材、目标、复习进度和错词创建第一个档案。积分、测验、小屋及未完成的练习仍在旧设备。</p>
            <label>家庭账号<input class="field" v-model.trim="importAccount" autocomplete="username" maxlength="32" required /></label>
            <label>家庭密码<input class="field" :key="'archive-confirm-'+credentialRevision" :disabled="importing" v-model="importPassword" type="password" autocomplete="current-password" minlength="10" maxlength="128" required /></label>
            <button class="btn block" :disabled="importing || !importAccount || importPassword.length < 10">{{ importing ? '正在迁入…' : transfer.count ? '确认导入，开始学习' : '只迁入档案设置' }}</button>
            <button class="btn line" type="button" :disabled="importing" @click="clearTransfer">取消导入</button>
          </form>
          <p v-if="transferMessage" class="error" role="status">{{ transferMessage }}</p>
        </div>
        <template v-if="!transfer">
        <fieldset class="enrolment" :disabled="locked">
        <label class="label">选一个头像颜色</label>
        <div class="avatars">
          <button
            v-for="item in AVATAR_OPTIONS"
            :key="item.id"
            type="button"
            class="avatar"
            :class="{ active: avatarId === item.id }"
            :title="item.label" :aria-description="item.label"
            :aria-label="nicknameInitial(nickname) ? nicknameInitial(nickname) + '，' + item.label : item.label" :aria-pressed="avatarId === item.id"
            :style="{ background: item.bg, borderColor: item.color }"
            @click="avatarId = item.id"
          >
            <span class="letter" :class="{ swatch: !nickname.trim() }" :style="{ background: item.color }">
              {{ nicknameInitial(nickname) || item.label.slice(0,2) }}
            </span>
            <span v-if="avatarId === item.id" class="tick">✓</span>
          </button>
        </div>
        <p class="hint">头像显示昵称首字。头像颜色保存在本机，换设备可重新选择。</p>

        <label class="label" for="child-nickname">你的昵称</label>
        <input id="child-nickname" v-model="nickname" class="field" maxlength="32" aria-describedby="child-nickname-help" :aria-invalid="!!nameError" placeholder="孩子昵称，例如小宇" />
        <small v-if="nameError" role="alert" class="error">{{nameError}}</small>
        <p class="hint" id="child-nickname-help">伙伴会这样称呼你。用 1–12 个字的昵称就好，不用写真实姓名、电话或学校。</p>

        <label class="label">正在读哪个学段？</label>
        <div class="pills">
          <button type="button" class="pill" :aria-pressed="stage === 'primary'" :class="{ active: stage === 'primary' }" @click="stage = 'primary'">
            小学
          </button>
          <button type="button" class="pill" :aria-pressed="stage === 'junior'" :class="{ active: stage === 'junior' }" @click="stage = 'junior'">
            初中
          </button>
        </div>

        <label class="label">年级</label>
        <div class="pills wrap">
          <button
            v-for="item in gradeOptions"
            :key="item"
            type="button"
            class="pill"
            :aria-pressed="grade === item" :class="{ active: grade === item }"
            @click="grade = item"
          >
            {{ gradeLabel(item) }}
          </button>
        </div>

        <label class="label" for="child-book">学习词书</label>
        <select id="child-book" v-model="textbookId" class="field" :disabled="loadingBooks || !!bookError">
          <option v-if="loadingBooks || bookError" value="">{{ loadingBooks ? '正在读取教材…' : '教材暂时无法读取' }}</option>
          <option v-else-if="!gradeBooks.length" value="">当前年级暂无可用教材</option>
          <option v-for="book in gradeBooks" :key="book.id" :value="book.id">
            {{ bookLabel(book) }}
          </option>
        </select>
        <p v-if="bookError" role="alert">{{ bookError }} <button class="pill" @click="loadBooks">重试</button></p>
        <p v-else-if="!loadingBooks && !gradeBooks.length" role="status" class="hint">请核对年级或稍后刷新教材，昵称会保留。 <button type="button" class="pill" @click="loadBooks">刷新教材</button></p>

        <label class="label">每天的新词目标</label>
        <div class="pills">
          <button
            v-for="goal in goals"
            :key="goal"
            type="button"
            class="pill"
            :aria-pressed="dailyGoal === goal" :class="{ active: dailyGoal === goal }"
            @click="dailyGoal = goal"
          >
            {{ goal }}词
          </button>
        </div>
        <label class="label">自选新词数<select class="field" v-model.number="dailyGoal"><option v-for="i in 30" :key="i" :value="i">{{i}} 词</option></select></label>
          <button class="pill pace-choice" type="button" :aria-pressed="paceWithReviews"
          :class="{active: paceWithReviews}" :disabled="loading" @click="paceWithReviews = !paceWithReviews">
          给复习留时间 · {{ paceWithReviews ? '已开启' : '已关闭' }}
        </button>
        <p class="hint">开启后，复习多时首页会少推荐新词。家长可随时调整开关和每日目标（1–30 词）。</p>

          <label v-if="route.query.from==='parent'"><input type="checkbox" v-model="backAfter"> 建档后回到家长中心</label>
        </fieldset>
        <button class="btn block" :disabled="loading || loadingBooks || !!bookError || !textbookId" @click="submit">
          {{ loading ? '保存中...' : retry ? '查询保存结果' : '创建档案，开始冒险' }}
        </button>
        <p role="alert" v-if="errorText && nickname.trim()" class="error">{{ errorText }}</p>
        </template>
      </div>

      <aside class="card pass">
        <img class="mascot" src="/illustrations/study-card.webp" alt="" />
        <div class="pass-card">
          <div class="pass-title">🏔 我的冒险通行证</div>
          <div class="pass-user">
            <img :src="avatarPreview" alt="" />
            <div>
              <strong>{{ nickname || '小探险家' }}</strong>
              <span>{{ volumeText }}</span>
            </div>
          </div>
          <div class="pass-meta">
            <span>目标 · 每天 {{ dailyGoal }} 词</span>
            <span>{{ selectedAvatar.label }}</span>
          </div>
        </div>
        <p class="motto">每个孩子，都有自己的成长节奏</p>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.enrolment { border:none;margin:0;padding:0;min-width:0;display:grid;gap:12px; }
.first-transfer, .first-transfer form {display:grid; gap:12px; min-width:0}
.first-transfer {padding:4px 0 18px}
.first-transfer label {display:grid; gap:6px; font-weight:700}
.first-transfer strong {overflow-wrap:anywhere}
.first-transfer button {white-space:normal}
.create {
  max-width: 1400px;
}

.intro h1 {
  margin-top: 0;
  font-size: 32px;
}

.layout {
  display: grid;
  grid-template-columns: 1.15fr 0.85fr;
  gap: 20px;
  align-items: start;
}

.form-title {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
}

.form-title h2 {
  margin: 0;
}

.badge {
  width: 36px;
  height: 36px;
  border-radius: 12px;
  display: grid;
  place-items: center;
  background: var(--brand-soft);
}

.label {
  display: block;
  margin-top: 18px;
  font-weight: 750;
}

.hint {
  margin: 8px 0 0;
  color: var(--muted);
  font-size: 13px;
}

.avatars {
  display: flex;
  gap: 12px;
  margin-top: 12px;
}

.avatar {
  position: relative;
  width: 68px;
  height: 68px;
  border-radius: 50%;
  border: 2px solid transparent;
  padding: 0;
  display: grid;
  place-items: center;
}

.avatar.active {
  box-shadow: 0 0 0 4px rgba(46, 176, 134, 0.15);
}

.letter {
  width: 52px;
  height: 52px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  color: #fff;
  font-size: 22px;
  font-weight: 800;
}

.tick {
  position: absolute;
  right: 2px;
  bottom: 2px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--brand);
  color: #fff;
  font-size: 11px;
  display: grid;
  place-items: center;
}

.pills {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 12px;
}

.pass {
  text-align: center;
  background:
    linear-gradient(180deg, #fff9ef 0%, #f4fbf7 55%, #e8f6ef 100%);
  min-height: 560px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 18px;
}

.mascot {
  width: min(220px, 70%);
  border-radius: 24px;
}

.pass-card {
  width: min(280px, 100%);
  padding: 18px;
  border-radius: 18px;
  background: #fff8e8;
  border: 1px solid #f0e2c8;
  text-align: left;
  box-shadow: var(--shadow);
}

.pass-title {
  font-weight: 800;
  margin-bottom: 12px;
}

.pass-user {
  display: flex;
  gap: 10px;
  align-items: center;
}

.pass-user img {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  object-fit: cover;
}

.pass-user strong {
  display: block;
}

.pass-user span,
.pass-meta span {
  color: var(--muted);
  font-size: 13px;
}

.pass-meta {
  display: flex;
  justify-content: space-between;
  margin-top: 14px;
}

.motto {
  margin: 0;
  padding: 10px 16px;
  border-radius: 999px;
  background: rgba(46, 176, 134, 0.12);
  color: var(--brand-dark);
  font-weight: 700;
  font-size: 13px;
}

.error {
  color: var(--danger);
}

@media (max-width: 960px) {
  .layout {
    grid-template-columns: 1fr;
  }
}

.layout {grid-template-columns:minmax(0,1.1fr) minmax(0,.9fr);}
.intro h1 {font-size:clamp(24px,2.6vw,34px);}
.form .label {margin-top:14px;font-size:15px;}
.form .field {margin-top:6px;}
.form .hint {margin-top:4px;}
.pace-choice { margin-top:12px; padding:8px 14px; }
.form .pill {min-height:42px;border-radius:14px;}
.pill.active {background:var(--brand);color:white;}
.avatar.active {box-shadow:0 0 0 3px #fff,0 0 0 5px #13876d;}
.pass {background:radial-gradient(ellipse at 85% 22%,#fff7d4,transparent 56%),#e0f7ed;border-color:#b5e1d0;min-width:0;}
.pass .mascot {mix-blend-mode:multiply;object-fit:contain;max-width:95%;border-radius:0;}
.pass-card {width:100%;max-width:335px;background:#fffaf0;border:2px dashed #e4ac53;box-shadow:0 6px 0 #f4deb5;}
.pass-meta {flex-wrap:wrap;}
@media(min-width:961px){.pass{position:sticky;top:24px;}}
@media(max-width:960px){.layout{grid-template-columns:1fr;}}
@media(max-width:430px){.avatars{gap:8px;}.avatar{width:52px;height:52px;}.avatar .letter{width:40px;height:40px;display:grid;place-items:center;line-height:1;}}
.avatar .letter.swatch {font-size:14px;white-space:nowrap;line-height:1.2;}
</style>
