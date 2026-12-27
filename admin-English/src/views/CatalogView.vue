<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import {
  deleteTextbook,
  deleteUnit,
  deleteWord,
  fetchTextbooks,
  fetchUnits,
  fetchWords,
  previewWordImport,
  publishWordImport,
  latestImport,
  rollbackWordImport,
  upsertTextbook,
  upsertUnit,
  upsertWord,
} from '../api'
import { useSessionStore } from '../stores/session'
import { AdminRequestError } from '../api/http'
import type { Textbook, Unit, Word } from '../types'

const session = useSessionStore()
const textbooks = ref<Textbook[]>([])
const units = ref<Unit[]>([])
let unitRequest = 0
let wordRequest = 0
const words = ref<Word[]>([])
const wordTotal = ref(0)
const wordPage = ref(1)
const wordPageSize = 30
const wordQ = ref('')
const textbookId = ref('')
const unitId = ref('')
const importText = ref('')
const importDrafts = new Map<string, string>()
const importBusy = ref(false)
const importStatus = ref('')
const wordPreview = ref<Awaited<ReturnType<typeof previewWordImport>> | null>(null)
watch([unitId, importText], () => { wordPreview.value = null; importStatus.value = '' })
async function previewImport() {
  if (!unitId.value || !importText.value.trim() || importBusy.value) return
  const unit = unitId.value, content = importText.value
  importBusy.value = true
  try {
    const result = await previewWordImport(unit, content)
    if (unitId.value === unit && importText.value === content) { wordPreview.value = result; importStatus.value = '请核对下方新增与更正内容。' }
  } catch (e) { if (unitId.value === unit && importText.value === content) importStatus.value = e instanceof Error ? e.message : '预览失败' }
  finally { importBusy.value = false }
}
async function publishImport() {
  const preview = wordPreview.value
  const content = importText.value
  if (!preview || importBusy.value || saveWordPending.value || preview.unitId !== unitId.value) return
  if (preview.rows.some(r=>r.before && r.before.meaning!==r.after.meaning) &&
      !confirm('本次会更正旧词释义并沿用原学习记录。请确认含义未变。不同词义请用新编号单独新增。')) return
  importBusy.value = true
  try {
    const result = await publishWordImport(preview.unitId, content, preview.previewId)
    if (unitId.value !== preview.unitId || importText.value !== content) return
    wordPreview.value = null
    try { await Promise.all([loadWords(), loadUnits()]) }
    catch { if(unitId.value===preview.unitId)importStatus.value='已发布，列表没有刷新。请重新读取词库，不要重复提交。'; return }
    if (unitId.value === preview.unitId && importText.value === content) {
      importStatus.value = '已发布 ' + result.count + ' 条单词。'
    }
  } catch (e) { if (unitId.value === preview.unitId && importText.value === content) importStatus.value = e instanceof Error ? e.message : '发布失败' }
  finally { importBusy.value = false }
}
async function rollbackImport() {
  if (!unitId.value || importBusy.value || saveWordPending.value) return
  importBusy.value = true
  const selected = unitId.value
  try {
    const key='wq-rollback:'+session.user?.id+':'+selected
    const unresolved = sessionStorage.getItem(key)
    const batch:Awaited<ReturnType<typeof latestImport>>=unresolved ? JSON.parse(unresolved) : await latestImport(selected)
    if (unitId.value!==selected) return
    if (!batch.revision) { importStatus.value='当前单元没有可撤销的批次。';return }
    const stamp=batch.publishedAt ? new Date(batch.publishedAt).toLocaleString('zh-CN') : ''
    if (!confirm((unresolved?'上次结果待确认。仅核对并重试批次 ':'撤销批次 ')+batch.revision+'（'+stamp+'，共 '+batch.count+' 个词）？学习记录将保留。')) return
    sessionStorage.setItem(key,JSON.stringify(batch))
    const result = await rollbackWordImport(selected, batch.revision).catch(reason=>{
      if(reason instanceof AdminRequestError && [400,404].includes(reason.status)) sessionStorage.removeItem(key)
      throw reason
    })
    sessionStorage.removeItem(key)
    if (unitId.value === selected) {
      wordPreview.value = null
      try { await Promise.all([loadWords(), loadUnits()]) }
      catch {if (unitId.value===selected) importStatus.value='该批次已撤销，列表没有刷新，请重新读取。';return}
      if (unitId.value === selected) importStatus.value = '已撤销批次 ' + result.revision + '，共 ' + result.count + ' 个词。'
    }
  } catch (error) { if (unitId.value === selected) importStatus.value = error instanceof Error ? error.message : '撤销失败' }
  finally { importBusy.value = false }
}

const loading = ref(false)
const error = ref('')
const message = ref('')

const tbFormInput = ref<HTMLInputElement | null>(null)
const tbForm = ref({
  id: '',
  name: '',
  publisher: '',
  grade: 3,
  volume: '上册',
})
const unitFormInput = ref<HTMLInputElement | null>(null)
const unitForm = ref({
  id: '',
  textbookId: '',
  title: '',
  order: 1,
  free: true,
})
const wordFormInput = ref<HTMLInputElement | null>(null)
const original = ref<Word>()
const wordForm = ref<Word>({
  id: '',
  unitId: '',
  spelling: '',
  phonetic: '',
  meaning: '',
  example: '',
})

let editRevision = 0
watch(wordForm, () => { editRevision++ }, { deep: true, flush: 'sync' })

async function loadTextbooks() {
  textbooks.value = await fetchTextbooks()
  if (!textbooks.value.some(book => book.id === textbookId.value)) {
    textbookId.value = textbooks.value[0]?.id || ''
  }
}

async function loadUnits() {
  const request = ++unitRequest
  if (!textbookId.value) {
    units.value = []
    unitId.value = ''
    return
  }
  const next = await fetchUnits(textbookId.value).catch(reason => {
    if (request === unitRequest) throw reason
    return []
  })
  if (request !== unitRequest) return
  units.value = next
  if (!units.value.find((u) => u.id === unitId.value)) {
    unitId.value = units.value[0]?.id || ''
  }
}

async function loadWords() {
  const request = ++wordRequest
  if (!unitId.value) {
    words.value = []
    wordTotal.value = 0
    return
  }
  const res = await fetchWords({
    unitId: unitId.value,
    q: wordQ.value.trim() || undefined,
    page: wordPage.value,
    pageSize: wordPageSize,
  }).catch(reason => {
    if (request === wordRequest) throw reason
    return null
  })
  if (request !== wordRequest || !res) return
  words.value = res.items
  rebaseEditor()
  wordTotal.value = res.total
}

async function refresh() {
  loading.value = true
  error.value = ''
  try {
    const selected = textbookId.value
    await loadTextbooks()
    // A change of selection starts its own load through the watchers below.
    if (selected === textbookId.value) {
      const unit = unitId.value
      await loadUnits()
      if (unit === unitId.value) await loadWords()
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

watch(textbookId, async (selected) => {
  // Close the old editor before the new list request can yield.
  units.value = []
  unitId.value = ''
  tbForm.value = { id: '', name: '', publisher: '', grade: 3, volume: '上册' }
  unitForm.value = { id: '', textbookId: selected, title: '', order: 1, free: true }
  error.value = ''
  try {
    await loadUnits()
  } catch (e) {
    if (selected === textbookId.value) error.value = e instanceof Error ? e.message : '加载失败'
  }
}, { flush: 'sync' })

watch(unitId, async (selected, previous) => {
  if (previous && importText.value) importDrafts.set(previous, importText.value)
  else if (previous) importDrafts.delete(previous)
  importText.value = importDrafts.get(selected) || ''
  wordPreview.value = null
  importStatus.value = ''
  words.value = []
  wordTotal.value = 0
  wordPage.value = 1
  wordQ.value = ''
  unitForm.value = { id: '', textbookId: textbookId.value, title: '', order: 1, free: true }
  resetWordForm()
  error.value = ''
  try {
    await loadWords()
  } catch (e) {
    if (selected === unitId.value) error.value = e instanceof Error ? e.message : '加载失败'
  }
}, { flush: 'sync' })

onMounted(refresh)

function editTextbook(t: Textbook) {
  textbookId.value = t.id
  tbFormInput.value?.focus()
  tbForm.value = {
    id: t.id,
    name: t.name,
    publisher: t.publisher,
    grade: t.grade,
    volume: t.volume,
  }
}

function editUnit(u: Unit) {
  unitId.value = u.id
  unitFormInput.value?.focus()
  unitForm.value = {
    id: u.id,
    textbookId: u.textbookId,
    title: u.title,
    order: u.order,
    free: true,
  }
}

function rebaseEditor() {
  const old = original.value
  if (!old) return
  const latest=words.value.find(w=>w.id===old.id)
  if (!latest) return
  const fields=['spelling','meaning','phonetic','example'] as const
  if(fields.every(k=>latest[k]===old[k]))return
  const draft=wordForm.value
  const collision=fields.some(k=>old[k]!==latest[k] && draft[k]!==old[k] && draft[k]!==latest[k])
  if(collision) {
    error.value='该词已被改动。已保留你的草稿，请在列表核对并重新选中最新版本后再修改。'
    return
  }
  for(const key of fields) if(draft[key]===old[key]) draft[key]=latest[key]
  draft.expectedVersion=latest.expectedVersion
  original.value={...latest}
  message.value='已读取最新词条，保留了不冲突的编辑。请核对后再保存。'
}

function editWord(w: Word) {
  error.value=''
  original.value={...w}
  wordForm.value = { ...w }
  wordFormInput.value?.focus()
}

function resetWordForm() {
  original.value=undefined
  wordForm.value = {
    id: '',
    unitId: unitId.value,
    spelling: '',
    phonetic: '',
    meaning: '',
    example: '',
  }
}

const saveTextbookPending = ref(false)

async function saveTextbook() {
  if (saveTextbookPending.value) return
  message.value = ''
  error.value = ''
  saveTextbookPending.value = true
  try {
    await upsertTextbook({ ...tbForm.value, grade: Number(tbForm.value.grade) })
    message.value = '教材已保存'
    await refresh()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败'
  } finally {
    saveTextbookPending.value = false
  }
}

async function removeTextbook(id: string) {
  const tb = textbooks.value.find((item) => item.id === id)
  const unitsCount = tb?._count?.units ?? 0
  if (
    !confirm(
      unitsCount > 0
        ? `教材「${id}」下还有 ${unitsCount} 个单元，需先删空单元。仍要尝试删除吗？`
        : `确认删除空教材「${id}」？`,
    )
  ) {
    return
  }
  error.value = ''
  try {
    await deleteTextbook(id)
    message.value = '教材已删除'
    if (textbookId.value === id) textbookId.value = ''
    await refresh()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '删除失败'
  }
}

const saveUnitPending = ref(false)

async function saveUnit() {
  if (saveUnitPending.value || !textbookId.value || unitForm.value.textbookId !== textbookId.value) return
  message.value = ''
  error.value = ''
  saveUnitPending.value = true
  try {
    const payload = {
      ...unitForm.value,
      textbookId: unitForm.value.textbookId || textbookId.value,
      order: Number(unitForm.value.order),
    }
    await upsertUnit(payload)
    message.value = '单元已保存'
    await loadUnits()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败'
  } finally {
    saveUnitPending.value = false
  }
}

async function removeUnit(id: string) {
  const unit = units.value.find((item) => item.id === id)
  const wordsCount = unit?._count?.words ?? 0
  if (
    !confirm(
      wordsCount > 0
        ? `单元「${id}」下还有 ${wordsCount} 个单词，需先删空单词。仍要尝试删除吗？`
        : `确认删除空单元「${id}」？`,
    )
  ) {
    return
  }
  error.value = ''
  try {
    await deleteUnit(id)
    message.value = '单元已删除'
    if (unitId.value === id) unitId.value = ''
    await loadUnits()
    await loadWords()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '删除失败'
  }
}

const saveWordPending = ref(false)

async function saveWord() {
  const selected = unitId.value
  if (importBusy.value || saveWordPending.value || !selected || wordForm.value.unitId !== selected) return
  if (original.value && original.value.meaning!==wordForm.value.meaning &&
      !confirm('这是同一含义的校对吗？旧记录会保留。新含义请取消并另建词条。')) return
  const revision = editRevision
  const editor = wordForm.value
  const submitted = { ...editor, id: editor.id || undefined }
  message.value = ''
  error.value = ''
  saveWordPending.value = true
  try {
    const saved = await upsertWord(submitted)
    if (selected !== unitId.value) return
    if (revision === editRevision) {
      resetWordForm()
      message.value = '单词已保存'
    } else if (wordForm.value === editor) {
      // Edits made while saving a new word are a newer draft of that item.
      if (!submitted.id && !editor.id && saved.id) {
        wordForm.value.id = saved.id
      }
      original.value={...saved}
      wordForm.value.expectedVersion=saved.expectedVersion
      message.value = '上一次修改已保存，当前编辑的内容还没有保存。'
    }
    await Promise.all([loadWords(),loadUnits()])
  } catch (e) {
    if (selected === unitId.value) error.value = e instanceof Error ? e.message : '保存失败'
  } finally {
    saveWordPending.value = false
  }
}

async function removeWord(id: string) {
  const selected = unitId.value
  if (
    !confirm(`确认删除单词「${id}」？若已有学习记录将被后端拒绝，避免误删。`)
  ) {
    return
  }
  error.value = ''
  try {
    await deleteWord(id)
    if (selected !== unitId.value) return
    if (wordForm.value.id === id) resetWordForm()
    message.value = '单词已删除'
    if (words.value.length === 1 && wordPage.value > 1) wordPage.value--
    await Promise.all([loadWords(),loadUnits()])
  } catch (e) {
    if (selected === unitId.value) error.value = e instanceof Error ? e.message : '删除失败'
  }
}

async function searchWords() {
  wordPage.value = 1
  error.value = ''
  try {
    await loadWords()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败'
  }
}

async function changeWordPage(delta: number) {
  const current = wordPage.value
  const selected = unitId.value
  wordPage.value = Math.max(1, current + delta)
  try {
    await loadWords()
  } catch (e) {
    if (selected !== unitId.value) return
    wordPage.value = current
    error.value = e instanceof Error ? e.message : '翻页失败，请重试'
  }
}
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1>词库管理</h1>
        <p>选择教材和单元可查看单词，点击「编辑」修改内容。</p>
      </div>
    </div>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <p v-if="message" class="ok" role="status">{{ message }}</p>
    <p v-if="loading" class="hint">加载中…</p>

    <div class="panel" style="margin-bottom: 14px">
      <div class="toolbar">
        <strong>教材</strong>
        <select v-model="textbookId" aria-label="选择教材">
          <option disabled value="">选择教材</option>
          <option v-for="t in textbooks" :key="t.id" :value="t.id">
            {{ t.name }}（{{ t._count?.units ?? 0 }} 单元）
          </option>
        </select>
      </div>
      <form class="form-grid" id="editor-tbForm" @submit.prevent="saveTextbook">
        <label>ID<input v-model.trim="tbForm.id" maxlength="128" required /></label>
        <label>名称<input ref="tbFormInput" v-model.trim="tbForm.name" required /></label>
        <label>出版社<input v-model="tbForm.publisher" /></label>
        <label>年级<input v-model.number="tbForm.grade" required min="1" max="9" step="1" type="number" /></label>
        <label>册别<input v-model="tbForm.volume" /></label>
      </form>
      <button class="btn" type="submit" form="editor-tbForm" :disabled="saveTextbookPending">保存教材</button>
      <div class="table-wrap" tabindex="0" style="margin-top: 12px">
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>名称</th>
              <th>年级</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="t in textbooks"
              :key="t.id"
              style="cursor: pointer"
              @click="editTextbook(t)"
            >
              <td>{{ t.id }}</td>
              <td>{{ t.name }}</td>
              <td>{{ t.grade }}{{ t.volume }}</td>
              <td>
                <button class="btn ghost sm" type="button" @click.stop="editTextbook(t)">编辑</button>
                <button
                  class="btn danger sm"
                  type="button"
                  :disabled="(t._count?.units ?? 0) > 0"
                  :title="(t._count?.units ?? 0) > 0 ? '请先移除下属单元' : '删除'"
                  @click.stop="removeTextbook(t.id)"
                >
                  删除
                </button>
              </td>
            </tr>
            <tr v-if="!textbooks.length">
              <td colspan="4" class="hint">暂无教材</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="panel" style="margin-bottom: 14px">
      <div class="toolbar">
        <strong>单元</strong>
        <select v-model="unitId" aria-label="选择单元">
          <option disabled value="">选择单元</option>
          <option v-for="u in units" :key="u.id" :value="u.id">
            {{ u.title }}（{{ u._count?.words ?? 0 }} 词）
          </option>
        </select>
      </div>
      <form class="form-grid" id="editor-unitForm" @submit.prevent="saveUnit">
        <label>ID<input v-model.trim="unitForm.id" maxlength="128" required /></label>
        <label>标题<input ref="unitFormInput" v-model.trim="unitForm.title" required /></label>
        <label>顺序<input v-model.number="unitForm.order" required min="1" step="1" type="number" /></label>
      </form>
      <button class="btn" type="submit" form="editor-unitForm" :disabled="saveUnitPending || !textbookId">保存单元</button>
      <div class="table-wrap" tabindex="0" style="margin-top: 12px">
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>标题</th>
              <th>顺序</th>

              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="u in units"
              :key="u.id"
              style="cursor: pointer"
              @click="editUnit(u)"
            >
              <td>{{ u.id }}</td>
              <td>{{ u.title }}</td>
              <td>{{ u.order }}</td>

              <td>
                <button class="btn ghost sm" type="button" @click.stop="editUnit(u)">编辑</button>
                <button
                  class="btn danger sm"
                  type="button"
                  :disabled="(u._count?.words ?? 0) > 0"
                  :title="(u._count?.words ?? 0) > 0 ? '请先移除下属单词' : '删除'"
                  @click.stop="removeUnit(u.id)"
                >
                  删除
                </button>
              </td>
            </tr>
            <tr v-if="!units.length">
              <td colspan="4" class="hint">当前教材暂无单元</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="panel">
      <div class="toolbar">
        <strong>单词</strong>
        <input
          v-model="wordQ"
          placeholder="搜索拼写 / 释义 / 音标"
          @keyup.enter="searchWords"
        />
        <button class="btn ghost sm" type="button" @click="searchWords">搜索</button>
        <span class="hint">共 {{ wordTotal }}</span>
      </div>
      <details v-if="unitId" class="word-import">
        <summary>批量导入与发布预览</summary>
        <p>从表格粘贴最多 100 行，列顺序为单词、中文释义、音标、例句。拼写和大小写相同才视为更正。换词请另建新编号。</p>
        <textarea v-model="importText" :disabled="importBusy" rows="5" aria-label="批量词表" placeholder="从表格复制单元格后粘贴到这里"></textarea>
        <button class="btn line" type="button" :disabled="importBusy || !importText.trim()" @click="previewImport">预览</button>
        <button class="btn line" type="button" :disabled="importBusy || !unitId" @click="rollbackImport">撤销上一次批量发布</button>
        <p role="status">{{ importStatus }}</p>
        <div v-if="wordPreview">
          <strong>{{ wordPreview.title }} · {{ wordPreview.rows.length }} 条</strong>
          <ol>
            <li v-for="row in wordPreview.rows" :key="row.after.spelling">
              <strong>{{ row.before ? "更正" : "新增" }} · {{ row.after.spelling }}</strong>
              <div v-if="row.before">原释义：{{ row.before.meaning }} · {{ row.before.phonetic }} · {{ row.before.example }}</div>
              <div>发布后：{{ row.after.meaning }} · {{ row.after.phonetic }} · {{ row.after.example }}</div>
            </li>
          </ol>
          <button class="btn" type="button" :disabled="importBusy" @click="publishImport">确认发布到当前单元</button>
        </div>
      </details>

      <form class="form-grid" id="editor-wordForm" @submit.prevent="saveWord">
        <label>ID（可空）<input :disabled="!unitId || !!original" v-model.trim="wordForm.id" maxlength="128" placeholder="留空自动生成" /></label>
        <label>拼写<input :disabled="!unitId" ref="wordFormInput" v-model.trim="wordForm.spelling" required /></label>
        <label>音标<input :disabled="!unitId" v-model="wordForm.phonetic" /></label>
        <label>释义<input :disabled="!unitId" v-model.trim="wordForm.meaning" required /></label>
        <label class="full">例句<input :disabled="!unitId" v-model="wordForm.example" /></label>
      </form>
      <div class="toolbar">
        <button class="btn" type="submit" form="editor-wordForm" :disabled="saveWordPending || importBusy || !unitId">保存单词</button>
        <button class="btn ghost" type="button" @click="resetWordForm">清空表单</button>
      </div>
      <div class="table-wrap" tabindex="0" style="margin-top: 12px">
        <table>
          <thead>
            <tr>
              <th>拼写</th>
              <th>音标</th>
              <th>释义</th>
              <th>例句</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="w in words"
              :key="w.id"
              style="cursor: pointer"
              @click="editWord(w)"
            >
              <td>{{ w.spelling }}</td>
              <td>{{ w.phonetic }}</td>
              <td>{{ w.meaning }}</td>
              <td>{{ w.example }}</td>
              <td style="white-space: nowrap">
                <button class="btn ghost sm" type="button" @click.stop="editWord(w)">
                  编辑
                </button>
                <button
                  class="btn danger sm"
                  type="button"
                  @click.stop="removeWord(w.id)"
                >
                  删除
                </button>
              </td>
            </tr>
            <tr v-if="!words.length">
              <td colspan="5" class="hint">
                {{ unitId ? '当前单元暂无单词' : '请先选择单元' }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="pager">
        <button
          class="btn ghost sm"
          type="button"
          :disabled="wordPage <= 1"
          @click="changeWordPage(-1)"
        >
          上一页
        </button>
        <span>第 {{ wordPage }} 页</span>
        <button
          class="btn ghost sm"
          type="button"
          :disabled="wordPage * wordPageSize >= wordTotal"
          @click="changeWordPage(1)"
        >
          下一页
        </button>
      </div>
    </div>
  </div>
</template>
