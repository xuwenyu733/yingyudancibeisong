<script setup lang="ts">
import { onMounted, onUnmounted, ref, computed, watch } from 'vue'
import { beijingTime } from '../beijing-time'
import { creditWallet, fetchChildren, fetchParents, manualCredits } from '../api'
import { AdminRequestError } from '../api/http'
import { useSessionStore } from '../stores/session'
import type { ChildRow, ParentRow } from '../types'

const session = useSessionStore()
const parents = ref<ParentRow[]>([])
const children = ref<ChildRow[]>([])
const visibleId = ref('')
function hideId() { visibleId.value = '' }
watch(children, hideId, { flush: 'sync' })
onMounted(() => {
  document.addEventListener('visibilitychange', hideId)
  window.addEventListener('pagehide', hideId)
})
onUnmounted(() => {
  document.removeEventListener('visibilitychange', hideId)
  window.removeEventListener('pagehide', hideId)
})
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
const receiptDamaged = ref(false)
let unreadable: string | null = null
const visibleText = (value: string) => /[^\s\p{Cf}\p{M}\u2800\u3164\uffa0]/u.test(value)
const reasonOK = computed(() => visibleText(creditForm.value.reason))
if (session.isSuper) {
  try {
    const raw = sessionStorage.getItem(receiptKey)
    if (raw !== null) {
      unreadable = raw
      const saved = JSON.parse(raw)
      if (typeof saved?.childId !== 'string' || !saved.childId.trim() ||
          typeof saved.reason !== 'string' || !visibleText(saved.reason) || saved.reason.length > 200 ||
          typeof saved.eventId !== 'string' || !saved.eventId.trim() || saved.eventId.length > 200 ||
          !Number.isSafeInteger(saved.amount) || saved.amount < 1 || saved.amount > 2147483647) {
        throw new Error()
      }
      pending.value = saved
      creditForm.value = { childId: saved.childId, amount: saved.amount, reason: saved.reason }
      unreadable = null
    }
  } catch {
    receiptDamaged.value = true
  }
}
function clearDamaged() {
  if (!receiptDamaged.value || !confirm('已核对上次发放的入账情况？仅清除本机读不出的记录，不会添加或撤回任何积分。')) return
  try {
    if (sessionStorage.getItem(receiptKey) !== unreadable) {
      error.value = '本机记录已变化，请重新打开本页再核对。'
      return
    }
    sessionStorage.removeItem(receiptKey)
    if (sessionStorage.getItem(receiptKey) !== null) throw new Error()
    receiptDamaged.value = false
    unreadable = null
    error.value = ''
  } catch {
    error.value = '本机存储暂时不可用，请先恢复存储再核对记录。'
  }
}

const target = computed(() => children.value.find((c) => c.id === creditForm.value.childId))
const maxCredit = computed(() => Math.max(0,2147483647-(target.value?.balance??0)))
const lookupDay = ref('')
const next = ref<string>()
const lookupAmount = ref<number>()
const receipt = ref<Credit & { balance?: number; blocked?: boolean }>()
const copied = ref('')
const lookup = ref('')
const records = ref<Awaited<ReturnType<typeof manualCredits>>['items']>()
const lookupNote = ref('')
const childError = ref('')
const parentError = ref('')
let receiptVersion = 0
watch(
  () => creditForm.value.childId,
  (selected, prior) => {
    receiptVersion++
    lookupDay.value=''
    lookupAmount.value=undefined
    next.value=undefined
    if (selected && selected!==prior) {
      receipt.value=undefined
      copied.value=''
      message.value=''
    }
    records.value = undefined
    lookupNote.value = lookup.value = ''
    if (!pending.value && prior && prior !== selected) {
      creditForm.value.amount = 10
      creditForm.value.reason = '后台手动加积分'
    }
  },
  { flush: 'sync' },
)
watch(
  lookup,
  () => {
    receiptVersion++
    records.value = undefined
    lookupNote.value = ''
  },
  { flush: 'sync' },
)
async function copyReceipt() {
  const number = receipt.value?.eventId
  if (!number) return
  try {
    await navigator.clipboard.writeText(number)
    if (receipt.value?.eventId===number) copied.value = '编号已复制'
  } catch {
    if (receipt.value?.eventId===number) copied.value = '请选中编号复制'
  }
}
const unsearched = ref(false)
const parentUnsearched = ref(false)
const parentSearching = ref(false)
let parentUntil: string | undefined, childUntil: string | undefined
let parentsVersion = 0
let childrenVersion = 0
const childSearching = ref(false)
watch(
  parentQ,
  () => {
    parentsVersion++
    parentUnsearched.value = true
    parentSearching.value = false
    parentError.value = ''
    parentPage.value = 1
    parentUntil = undefined
    parents.value = []
    parentTotal.value = 0
  },
  { flush: 'sync' },
)
watch(
  childQ,
  () => {
    unsearched.value = true
    childrenVersion++
    childSearching.value = false
    childError.value = ''
    childPage.value = 1
    childUntil = undefined
    children.value = []
    childTotal.value = 0
    if (!pending.value) creditForm.value.childId = ''
  },
  { flush: 'sync' },
)
watch([lookupAmount, lookupDay], () => {
  receiptVersion++
  records.value = undefined
  lookupNote.value = ''
  next.value = undefined
})
async function checkHistory(append = false) {
  if (!target.value && !pending.value) return
  if (lookupAmount.value!=null && String(lookupAmount.value)!=='' &&
    (!Number.isSafeInteger(lookupAmount.value)||lookupAmount.value<1||lookupAmount.value>2147483647)){
    lookupNote.value='请填写有效的正整数积分数量，或留空查全部金额。'
    return
  }
  const version = ++receiptVersion
  if (!append) {
    records.value = undefined
    next.value = undefined
  }
  lookupNote.value = '正在核对…'
  try {
    const matches = await manualCredits(
      creditForm.value.childId,
      lookup.value.trim() || undefined,
      append ? next.value : undefined,
      lookupAmount.value || undefined,
      lookupDay.value || undefined,
    )
    if (version !== receiptVersion) return
    next.value = matches.next
    records.value = [...(records.value || []), ...matches.items]
    lookupNote.value = matches.items.length
      ? '已入账的人工发放记录'
      : '暂未查到入账记录，请核对孩子与编号，勿直接重复发放。'
  } catch {
    if (version === receiptVersion) lookupNote.value = '查询失败，请稍后重新查询。'
  }
}
async function loadParents() {
  const version = ++parentsVersion
  parentSearching.value = true
  try {
    const res = await fetchParents({
      until: parentUntil,
      q: parentQ.value.trim() || undefined,
      page: parentPage.value,
      pageSize,
    })
    if (version !== parentsVersion) return
    parentUntil = res.until
    parentError.value = ''
    parentUnsearched.value = false
    parents.value = res.items
    parentTotal.value = res.total
  } catch (error) {
    if (version === parentsVersion) throw error
  } finally {
    if (version === parentsVersion) parentSearching.value = false
  }
}

async function loadChildren() {
  const version = ++childrenVersion
  childSearching.value = true
  try {
    const res = await fetchChildren({
      until: childUntil,
      q: childQ.value.trim() || undefined,
      page: childPage.value,
      pageSize,
    })
    if (version !== childrenVersion) return
    childUntil = res.until
    childError.value = ''
    children.value = res.items
    unsearched.value = false
    if (!pending.value && !target.value) creditForm.value.childId = ''
    childTotal.value = res.total
  } catch (error) {
    if (version === childrenVersion) throw error
  } finally {
    if (version === childrenVersion) childSearching.value = false
  }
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
  parentUntil = undefined
  parentError.value = ''
  parentPage.value = 1
  try {
    await loadParents()
  } catch (e) {
    parentError.value = e instanceof Error ? e.message : '加载失败'
  }
}

async function searchChildren() {
  childUntil = undefined
  childError.value = ''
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
  try {
    sessionStorage.removeItem(receiptKey)
  } catch {
    /* replay is idempotent */
  }
}

async function doCredit() {
  if (crediting.value || !session.isSuper || receiptDamaged.value) return
  if (!pending.value && (!target.value || loading.value)) {
    error.value = '请在当前列表重新选择要加分的孩子。'
    return
  }
  const { childId, amount, reason } = pending.value || creditForm.value
  if(!pending.value && amount>maxCredit.value){
    error.value='积分余额会超过上限，请核对数量。本次没有发放。'
    return
  }
  if (!childId.trim() || !Number.isSafeInteger(amount) || amount < 1 || !visibleText(reason)) {
    error.value = '请填写孩子 ID、正整数积分和发放原因'
    return
  }
  error.value = ''
  message.value = ''
  if (!pending.value) {
    try {
      const eventId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
        n.toString(16).padStart(2, '0'),
      ).join('')
      const operation = { childId: childId.trim(), amount, reason: reason.trim(), eventId }
      const line=JSON.stringify(operation)
      sessionStorage.setItem(receiptKey, line)
      if(sessionStorage.getItem(receiptKey)!==line)throw new Error()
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
      amount: operation.amount,
      reason: operation.reason,
      eventId: operation.eventId,
    })
    // Keep the same local receipt when a gateway returns incomplete JSON.
    if(!result||typeof result.applied!=='boolean'||result.delta!==operation.amount||
      !Number.isSafeInteger(result.balance)||result.balance<0)throw new Error()
    receipt.value = { ...operation, balance: result.balance }
    copied.value = ''
    clearCredit()
    creditForm.value.childId = ''
    message.value = result.applied ? '积分已发放' : '这笔积分已入账，没有重复发放。'
    try {
      await loadChildren()
    } catch {
      error.value = '列表暂时无法刷新，积分已入账，请勿重新发放。'
    }
  } catch (e) {
    if (e instanceof AdminRequestError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) {
      if (e.status === 409) {
        receipt.value = { ...operation, blocked: true }
        copied.value = ''
      }
      clearCredit()
      error.value = e.message
    } else {
      error.value = '未收到发放结果，请核对这笔操作。重试不会重复发放。'
    }
  } finally {
    crediting.value = false
  }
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
      <div v-if="receiptDamaged" role="alert" class="err">
        上次发放的本机记录无法读取。请先选中对应的孩子，核对人工加分记录，避免重复发放。
        <button type="button" class="btn line" @click="clearDamaged">已核对，清除损坏记录</button>
      </div>
      <div v-if="receipt" class="receipt">
        <strong>{{ receipt.blocked ? '该编号存在冲突，请核对原单，勿重复发放' : '发放回单' }}</strong>
        · 档案尾号 {{ receipt.childId.slice(-6) }} · {{ receipt.blocked ? '申请' : '入账' }}
        {{ receipt.amount }} 分
        <span v-if="!receipt.blocked"> · 余额 {{ receipt.balance }}</span>
        <div>
          <code>{{ receipt.eventId }}</code>
          <button class="btn ghost sm" type="button" @click="copyReceipt">复制编号</button> {{ copied }}
        </div>
      </div>
      <p v-if="target" role="status">
        发给 {{ target.nickname }} · 尾号 {{ target.id.slice(-6) }} · {{ target.grade }} 年级 · 家长
        {{ target.parentNickname }} · 当前 {{ target.balance }} 分
      </p>
      <p v-else-if="!pending" class="hint">请先在下方孩子列表选中并核对档案。</p>
      <p v-if="pending" style="overflow-wrap: anywhere">
        原操作编号 {{ pending.eventId }} · 档案尾号 {{ pending.childId.slice(-6) }} · {{ pending.amount }} 分
      </p>
      <p v-if="pending && !crediting" role="status">上次发放结果待确认，请用原操作编号核对。</p>
      <div class="form-grid">
        <label>
          孩子 ID
          <input autocomplete="off" :disabled="crediting || !!pending" v-model="creditForm.childId" list="child-ids" />
          <datalist id="child-ids">
            <option v-for="c in children" :key="c.id" :value="c.id">
              {{ c.nickname }}
            </option>
          </datalist>
        </label>
        <label
          >数量<input
            :disabled="crediting || !!pending"
            ref="creditInput"
            v-model.number="creditForm.amount"
            :max="pending ? 2147483647 : maxCredit"
            type="number"
            min="1"
        /></label>
        <label class="full"
          >原因<input :disabled="crediting || !!pending" v-model="creditForm.reason" maxlength="200"
        /></label>
      </div>
      <button
        class="btn"
        type="button"
        @click="doCredit"
        :disabled="
          crediting ||
          (!pending && (!target || loading)) ||
          !creditForm.childId.trim() ||
          receiptDamaged || !reasonOK ||
          !Number.isSafeInteger(creditForm.amount) ||
          creditForm.amount < 1 || (!pending && creditForm.amount > maxCredit)
        "
      >
        {{ crediting ? '核对中…' : pending ? '核对并完成发放' : '发放积分' }}
      </button>
      <p v-if="!pending && !reasonOK" class="err" role="alert">请填写看得见的发放原因。</p>
      <p v-if="target && !pending && creditForm.amount > maxCredit" role="alert" class="err">
        余额将超过上限。本次最多可发放 {{ maxCredit }} 分。
      </p>
      <details v-if="target || pending" style="margin-top: 12px">
        <summary>查这位孩子的人工加分记录</summary>
        <div class="toolbar">
          <input autocomplete="off" aria-label="操作编号" v-model="lookup" placeholder="留空查最近 20 笔" maxlength="200" />
          <button class="btn line" type="button" @click="checkHistory()">只查入账结果</button>
          <input type="date" aria-label="按北京时间查账" v-model="lookupDay" />
          <input
            aria-label="按加分金额"
            v-model.number="lookupAmount"
            placeholder="可选金额"
            type="number"
            min="1"
          />
          <button
            class="btn line"
            type="button"
            v-if="records?.length && next"
            :disabled="lookupNote === '正在核对…'"
            @click="checkHistory(true)"
          >
            更早的记录
          </button>
        </div>
        <p role="status">{{ lookupNote }}</p>
        <p v-for="r in records" :key="r.eventId">
          {{ beijingTime(r.createdAt) }} · 加 {{ r.delta }} 分 · 余额 {{ r.balanceAfter }} · 编号
          {{ r.eventId }}
        </p>
      </details>
    </div>

    <div class="panel" style="margin-bottom: 14px">
      <div class="toolbar">
        <strong>家长</strong><span role="alert" class="err" v-if="parentError">{{ parentError }}</span>
        <input
          aria-label="搜索家长" autocomplete="off"
          v-model="parentQ"
          placeholder="昵称 / 完整账号标识 / ID"
          @keyup.enter="searchParents"
        />
        <button class="btn ghost sm" type="button" @click="searchParents">搜索</button>
        <span class="hint" role="status">{{
          parentSearching ? '正在查找…' : parentUnsearched ? '输入后请搜索' : '共 ' + parentTotal
        }}</span>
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
              <td>
                {{ p.nickname }} <small>· 家庭尾号 {{ p.id.slice(-6) }}</small>
              </td>
              <td>{{ p.openid }}</td>
              <td>{{ p.childrenCount }}</td>
              <td>{{ p.ordersCount }}</td>
            </tr>
            <tr v-if="!parents.length && !parentUnsearched && !parentSearching">
              <td colspan="4" class="hint">暂无数据</td>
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
        <strong>孩子</strong><span role="alert" class="err" v-if="childError">{{ childError }}</span>
        <input
          aria-label="搜索孩子" autocomplete="off"
          v-model="childQ"
          placeholder="搜索昵称 / 家长 / ID"
          @keyup.enter="searchChildren"
        />
        <button class="btn ghost sm" type="button" @click="searchChildren">搜索</button>
        <span class="hint">{{
          childSearching ? '正在查找…' : unsearched ? '输入后请搜索' : '共 ' + childTotal
        }}</span>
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
              <th>档案编号</th>
              <th v-if="session.isSuper"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in children" data-child-row :key="c.id" :class="{ selected: target?.id === c.id }">
              <td>{{ c.nickname }}</td>
              <td>{{ c.grade }}</td>
              <td>{{ c.parentNickname }}</td>
              <td>{{ c.balance }}</td>
              <td>{{ c.sets ?? '—' }} / {{ c.attempts }} / {{ c.diagnostic ?? '—' }}</td>
              <td>
                <button type="button" class="btn ghost sm" :aria-expanded="visibleId === c.id"
                  :aria-label="visibleId === c.id ? '隐藏档案编号' : '查看完整编号，尾号 ' + c.id.slice(-6)"
                  @click="visibleId = visibleId === c.id ? '' : c.id">
                  {{ visibleId === c.id ? '收起编号' : '尾号 ' + c.id.slice(-6) }}
                </button>
                <div v-if="visibleId === c.id" style="max-width: 18em; overflow-wrap: anywhere">{{ c.id }}</div>
              </td>
              <td v-if="session.isSuper">
                <button
                  class="btn ghost sm"
                  type="button"
                  :disabled="crediting || !!pending"
                  @click="pickChild(c)"
                  :aria-description="c.nickname + ' · 档案尾号 ' + c.id.slice(-6)"
                >
                  选中加分
                </button>
              </td>
            </tr>
            <tr v-if="!children.length && !unsearched && !childSearching">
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

<style scoped>
.receipt {
  padding: 14px;
  border-radius: 14px;
  background: #e5f6ec;
  overflow-wrap: anywhere;
}
tr.selected td {
  background: #e3f5ec;
}
@media (max-width: 680px) {
  .table-wrap:has([data-child-row]) table,
  .table-wrap:has([data-child-row]) tbody {
    display: block;
    width: 100%;
    min-width: 0;
  }
  .table-wrap:has([data-child-row]) thead {
    display: none;
  }
  tr[data-child-row] {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    border-bottom: 2px solid #bfdbd2;
  }
  tr[data-child-row] td {
    white-space: normal;
    overflow-wrap: anywhere;
    text-align: left;
    padding: 8px;
  }
  tr[data-child-row] td:first-child {
    font-weight: bold;
  }
  tr[data-child-row] td:nth-child(2)::after {
    content: ' 年级';
  }
  tr[data-child-row] td:nth-child(3)::before {
    content: '家长 ';
  }
  tr[data-child-row] td:nth-child(4)::after {
    content: ' 分';
  }
  tr[data-child-row] td:nth-child(5),
  tr[data-child-row] td:nth-child(6) {
    grid-column: 1/-1;
  }
  tr[data-child-row] td:nth-child(5)::before {
    content: '组 / 正式 / 诊断　';
  }
  tr[data-child-row] td:nth-child(7) {
    grid-column: 2;
    grid-row: 1;
  }
}
</style>
