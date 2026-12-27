<script setup lang="ts">
import { onMounted, ref, computed, watch } from 'vue'
import { beijingTime } from '../beijing-time'
import { creditWallet, fetchChildren, fetchParents, manualCredits } from '../api'
import { AdminRequestError } from '../api/http'
import { useSessionStore } from '../stores/session'
import type { ChildRow, ParentRow } from '../types'

const session = useSessionStore()
const parents = ref<ParentRow[]>([])
const children = ref<ChildRow[]>([])
const parentTotal = ref(0)
const childTotal = ref(0)
const parentPage = ref(1)
const childPage = ref(1)
const parentQ = ref('')
const childQ = ref('')
const pageSize = 20
const loading = ref(false)
const error = ref('')
const message = ref('')
const creditInput = ref<HTMLInputElement | null>(null)
const crediting = ref(false)
const creditForm = ref({ childId: '', amount: 10, reason: '后台手动加积分' })

type Credit = typeof creditForm.value & { eventId: string }
const receiptKey = 'wq-admin-credit:' + session.user?.id
const pending = ref<Credit | null>(null)
try {
  const saved = JSON.parse(sessionStorage.getItem(receiptKey) || 'null')
  if (typeof saved?.childId === 'string' && typeof saved.reason === 'string' &&
      typeof saved.eventId === 'string' && Number.isSafeInteger(saved.amount) && saved.amount > 0) {
    pending.value = saved
    creditForm.value = { childId: saved.childId, amount: saved.amount, reason: saved.reason }
  }
} catch { /* A new operation checks that it can persist before sending. */ }

const target = computed(()=>children.value.find(c=>c.id===creditForm.value.childId))
const lookup=ref('')
const records=ref<Awaited<ReturnType<typeof manualCredits>>['items']>()
const lookupNote=ref('')
const childError=ref('')
const parentError=ref('')
let receiptVersion=0
watch(()=>creditForm.value.childId,()=>{receiptVersion++;records.value=undefined;lookupNote.value='';lookup.value=''}, {flush:'sync'})
watch(childQ,()=>{childrenVersion++;children.value=[];childTotal.value=0;if (!pending.value) creditForm.value.childId=''}, {flush:'sync'})
async function checkHistory() {
  if(!target.value && !pending.value)return
  const version=++receiptVersion
  records.value=undefined
  lookupNote.value='正在核对…'
  try {
    const matches=await manualCredits(creditForm.value.childId, lookup.value.trim() || undefined)
    if(version!==receiptVersion)return
    records.value=matches.items
    lookupNote.value=matches.items.length?'已入账的人工发放记录':'暂未查到入账记录，请核对孩子与编号，勿直接重复发放。'
  } catch {if(version===receiptVersion)lookupNote.value='查询失败，请稍后重新查询。'}
}
let parentsVersion = 0
let childrenVersion = 0
async function loadParents() {
  const version = ++parentsVersion
  try {
    const res = await fetchParents({
      q: parentQ.value.trim() || undefined, page: parentPage.value, pageSize,
    })
    if (version !== parentsVersion) return
    parentError.value=''
    parents.value = res.items
    parentTotal.value = res.total
  } catch (error) { if (version === parentsVersion) throw error }
}

async function loadChildren() {
  const version = ++childrenVersion
  try {
    const res = await fetchChildren({
      q: childQ.value.trim() || undefined, page: childPage.value, pageSize,
    })
    if (version !== childrenVersion) return
    childError.value=''
    children.value = res.items
    if(!pending.value && !target.value)creditForm.value.childId=''
    childTotal.value = res.total
  } catch (error) { if (version === childrenVersion) throw error }
}

async function reload() {
  loading.value = true
  error.value = ''
  try {
    await Promise.all([loadParents(), loadChildren()])
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

onMounted(reload)

async function searchParents() {
  parentPage.value = 1
  try {
    await loadParents()
  } catch (e) {
    parentError.value = e instanceof Error ? e.message : '加载失败'
  }
}

async function searchChildren() {
  childPage.value = 1
  try {
    await loadChildren()
  } catch (e) {
    childError.value = e instanceof Error ? e.message : '加载失败'
  }
}

async function changeParentPage(delta: number) {
  if (loading.value) return
  const previous = parentPage.value
  parentPage.value = Math.max(1, previous + delta)
  loading.value = true
  error.value = ''
  try {
    await loadParents()
  } catch (e) {
    parentPage.value = previous
    error.value = e instanceof Error ? e.message : '翻页失败，请重试'
  } finally {
    loading.value = false
  }
}

async function changeChildPage(delta: number) {
  if (loading.value) return
  const previous = childPage.value
  childPage.value = Math.max(1, previous + delta)
  loading.value = true
  error.value = ''
  try {
    await loadChildren()
  } catch (e) {
    childPage.value = previous
    error.value = e instanceof Error ? e.message : '翻页失败，请重试'
  } finally {
    loading.value = false
  }
}

function pickChild(c: ChildRow) {
  if (pending.value || crediting.value) return
  creditForm.value.childId = c.id
  creditInput.value?.focus()
}

function clearCredit() {
  pending.value = null
  try { sessionStorage.removeItem(receiptKey) } catch { /* replay is idempotent */ }
}

async function doCredit() {
  if (crediting.value || !session.isSuper) return
  if(!pending.value && (!target.value || loading.value)) {error.value='请在当前列表重新选择要加分的孩子。';return}
  const { childId, amount, reason } = pending.value || creditForm.value
  if (!childId.trim() || !Number.isSafeInteger(amount) || amount < 1 || !reason.trim()) {
    error.value = '请填写孩子 ID、正整数积分和发放原因'
    return
  }
  error.value = ''
  message.value = ''
  if (!pending.value) {
    try {
      const eventId = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
      const operation = { childId: childId.trim(), amount, reason: reason.trim(), eventId }
      sessionStorage.setItem(receiptKey, JSON.stringify(operation))
      pending.value = operation
    } catch {
      error.value = '无法保存操作编号，本次没有发放。请检查浏览器存储后再试。'
      return
    }
  }
  const operation = pending.value
  crediting.value = true
  try {
    const result = await creditWallet(operation.childId, {
      amount: operation.amount, reason: operation.reason, eventId: operation.eventId,
    })
    clearCredit()
    creditForm.value.childId = ''
    message.value = result.applied ? '积分已发放' : '这笔积分已入账，没有重复发放。'
    try { await loadChildren() }
    catch { error.value = '列表暂时无法刷新，积分已入账，请勿重新发放。' }
  } catch (e) {
    if (e instanceof AdminRequestError && e.status >= 400 && e.status < 500 && e.status !== 408) {
      clearCredit()
      error.value = e.message
    } else {
      error.value = '未收到发放结果，请核对这笔操作。重试不会重复发放。'
    }
  } finally { crediting.value = false }
}
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1>家长 / 孩子</h1>
        <p>支持搜索分页{{ session.isSuper ? ' · 超管可调积分' : '' }}</p>
      </div>
    </div>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <p v-if="message" class="ok" role="status">{{ message }}</p>
    <p v-if="loading" class="hint">加载中…</p>

    <div v-if="session.isSuper" class="panel" style="margin-bottom: 14px">
      <div class="toolbar"><strong>手动加积分</strong></div>
      <p v-if="target" role="status">发给 {{target.nickname}} · {{target.grade}} 年级 · 家长 {{target.parentNickname}} · 当前 {{target.balance}} 分</p>
      <p v-else-if="!pending" class="hint">请先在下方孩子列表选中并核对档案。</p>
      <p v-if="pending" style="overflow-wrap:anywhere">原操作编号 {{pending.eventId}} · 孩子 {{pending.childId}} · {{pending.amount}} 分</p>
      <p v-if="pending && !crediting" role="status">上次发放结果待确认，请用原操作编号核对。</p>
      <div class="form-grid">
        <label>
          孩子 ID
          <input :disabled="crediting || !!pending" v-model="creditForm.childId" list="child-ids" />
          <datalist id="child-ids">
            <option v-for="c in children" :key="c.id" :value="c.id">
              {{ c.nickname }}
            </option>
          </datalist>
        </label>
        <label>数量<input :disabled="crediting || !!pending" ref="creditInput" v-model.number="creditForm.amount" type="number" min="1" /></label>
        <label class="full">原因<input :disabled="crediting || !!pending" v-model="creditForm.reason" maxlength="200" /></label>
      </div>
      <button class="btn" type="button" @click="doCredit" :disabled="crediting || (!pending && (!target || loading)) || !creditForm.childId.trim() || !creditForm.reason.trim() || !Number.isSafeInteger(creditForm.amount) || creditForm.amount < 1">{{ crediting ? '核对中…' : pending ? '核对并完成发放' : '发放积分' }}</button>
      <details v-if="target || pending" style="margin-top:12px">
        <summary>查这位孩子的人工加分记录</summary>
        <div class="toolbar"><input aria-label="操作编号" v-model="lookup" placeholder="留空查最近 20 笔" maxlength="200" />
        <button class="btn line" type="button" @click="checkHistory">只查入账结果</button></div>
        <p role="status">{{lookupNote}}</p>
        <p v-for="r in records" :key="r.eventId">{{beijingTime(r.createdAt)}} · 加 {{r.delta}} 分 · 余额 {{r.balanceAfter}} · 编号 {{r.eventId}}</p>
      </details>
    </div>

    <div class="panel" style="margin-bottom: 14px">
      <div class="toolbar">
        <strong>家长</strong><span role="alert" class="err" v-if="parentError">{{parentError}}</span>
        <input
          v-model="parentQ"
          placeholder="昵称 / 完整账号标识 / ID"
          @keyup.enter="searchParents"
        />
        <button class="btn ghost sm" type="button" @click="searchParents">搜索</button>
        <span class="hint">共 {{ parentTotal }}</span>
      </div>
      <div class="table-wrap" tabindex="0">
        <table>
          <thead>
            <tr>
              <th>昵称</th>
              <th>账号标识（尾号）</th>
              <th>孩子数</th>
              <th>订单数</th>

            </tr>
          </thead>
          <tbody>
            <tr v-for="p in parents" :key="p.id">
              <td>{{ p.nickname }}</td>
              <td>{{ p.openid }}</td>
              <td>{{ p.childrenCount }}</td>
              <td>{{ p.ordersCount }}</td>

            </tr>
            <tr v-if="!parents.length">
              <td colspan="5" class="hint">暂无数据</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="pager">
        <button class="btn ghost sm" type="button" :disabled="parentPage <= 1" @click="changeParentPage(-1)">
          上一页
        </button>
        <span>第 {{ parentPage }} 页</span>
        <button
          class="btn ghost sm"
          type="button"
          :disabled="parentPage * pageSize >= parentTotal"
          @click="changeParentPage(1)"
        >
          下一页
        </button>
      </div>
    </div>

    <div class="panel">
      <div class="toolbar">
        <strong>孩子</strong><span role="alert" class="err" v-if="childError">{{childError}}</span>
        <input
          v-model="childQ"
          placeholder="搜索昵称 / 家长 / ID"
          @keyup.enter="searchChildren"
        />
        <button class="btn ghost sm" type="button" @click="searchChildren">搜索</button>
        <span class="hint">共 {{ childTotal }}</span>
      </div>
      <div class="table-wrap" tabindex="0">
        <table>
          <thead>
            <tr>
              <th>昵称</th>
              <th>年级</th>
              <th>家长</th>
              <th>积分</th>
              <th>累计学习（已结算组 / 正式词次 / 诊断题）</th>
              <th>ID</th>
              <th v-if="session.isSuper"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in children" :key="c.id">
              <td>{{ c.nickname }}</td>
              <td>{{ c.grade }}</td>
              <td>{{ c.parentNickname }}</td>
              <td>{{ c.balance }}</td>
              <td>{{ c.sets ?? "—" }} / {{ c.attempts }} / {{c.diagnostic ?? "—"}}</td>
              <td>{{ c.id }}</td>
              <td v-if="session.isSuper">
                <button class="btn ghost sm" type="button" :disabled="crediting || !!pending" @click="pickChild(c)">选中加分</button>
              </td>
            </tr>
            <tr v-if="!children.length">
              <td :colspan="session.isSuper ? 7 : 6" class="hint">暂无数据</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="pager">
        <button class="btn ghost sm" type="button" :disabled="childPage <= 1" @click="changeChildPage(-1)">
          上一页
        </button>
        <span>第 {{ childPage }} 页</span>
        <button
          class="btn ghost sm"
          type="button"
          :disabled="childPage * pageSize >= childTotal"
          @click="changeChildPage(1)"
        >
          下一页
        </button>
      </div>
    </div>
  </div>
</template>
