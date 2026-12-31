<script setup lang="ts">
import { onBeforeRouteLeave } from 'vue-router'
import { snapshot, clipUrl } from '../api'
import { onMounted, onScopeDispose, ref, watch, computed } from 'vue'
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
const readOnly = computed(() => session.user?.role === 'EDITOR')
const textbooks = ref<Textbook[]>([])
const units = ref<Unit[]>([])
let unitRequest = 0
let wordRequest = 0
const words = ref<Word[]>([])
const wordTotal = ref(0)
const wordPage = ref(1)
const wordPageSize = 30
const wordQ = ref('')
const waitingForSearch = ref(false)
const loadingWords = ref(false)
watch(wordQ, () => {
  // A row from a different query must never remain a live edit/delete target.
  ++wordRequest
  waitingForSearch.value = true
  loadingWords.value = false
  words.value = []
  wordPage.value = 1
  wordTotal.value = 0
}, { flush: 'sync' })
const textbookId = ref('')
const unitId = ref('')
const importText = ref('')
const importDrafts = new Map<string, string>()
const importBusy = ref(false)
const importStatus = ref('')
const filter = ref('all')
const searchAll = ref('')
const results = ref<Word[]>([])
let findTurn = 0
function cancelSearch(){ findTurn++; results.value=[] }
async function find() {
  const id = ++findTurn
  results.value = []
  if (!searchAll.value.trim()) return
  try {
    const r = await fetchWords({ q: searchAll.value.trim(), pageSize: 100 })
    if (id === findTurn) {
      results.value = r.items
      message.value = r.total + ' 条匹配，最多显示前 100 条'
    }
  } catch {
    if (id === findTurn) error.value = '跨册查找失败，请重试。'
  }
}
async function exportBooks() {
  try {
    const data = await snapshot()
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }))
    link.download = '教学内容快照-' + Date.now() + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  } catch {
    error.value = '暂时无法生成快照，请重试。'
  }
}
const wordPreview = ref<Awaited<ReturnType<typeof previewWordImport>> | null>(null)
const totals = computed(() => {
  const list = wordPreview.value?.rows || []
  return {
    fresh: list.filter((r) => !r.before && !r.needsChoice).length,
    unchanged: list.filter((r) => r.changed === false).length,
    renew: list.filter((r) => r.before && r.changed !== false).length,
    conflicts: list.filter((r) => r.needsChoice).length,
  }
})
const previewRows = computed(() =>
  (wordPreview.value?.rows || []).filter(
    (r) =>
      filter.value === 'all' ||
      (filter.value === 'edited'
        ? r.changed !== false && !r.needsChoice
        : r.needsChoice || r.media?.checkSentence || !r.media?.audio ||
          (!!r.after.example && !r.media?.exampleAudio) ||
          (!!r.previousMedia?.exampleAudio && !r.media?.exampleAudio)),
  ),
)
watch([unitId, importText], () => {
  wordPreview.value = null
  importStatus.value = ''
})
async function previewImport() {
  if (!unitId.value || !importText.value.trim() || importBusy.value) return
  const unit = unitId.value,
    content = importText.value
  importBusy.value = true
  try {
    const result = await previewWordImport(unit, content)
    if (unitId.value === unit && importText.value === content) {
      filter.value = 'all'
      wordPreview.value = result
      importStatus.value = '请核对下方新增与更正内容。'
    }
  } catch (e) {
    if (unitId.value === unit && importText.value === content)
      importStatus.value = e instanceof Error ? e.message : '预览失败'
  } finally {
    importBusy.value = false
  }
}
async function publishImport() {
  const preview = wordPreview.value
  const content = importText.value
  if (
    readOnly.value ||
    !preview ||
    importBusy.value ||
    saveWordPending.value ||
    preview.unitId !== unitId.value
  )
    return
  if (
    preview.rows.some((r) => r.before && r.before.meaning !== r.after.meaning) &&
    !confirm('本次会更正旧词释义并沿用原学习记录。请确认含义未变。不同词义请用新编号单独新增。')
  )
    return
  importBusy.value = true
  try {
    const needsCheck = preview.rows.some((r) => r.media?.checkSentence)
    if (needsCheck && !confirm('部分例句未匹配原词，请确认已核对词形及含义。')) return
    const result = await publishWordImport(preview.unitId, content, preview.previewId, needsCheck)
    if (unitId.value !== preview.unitId || importText.value !== content) return
    wordPreview.value = null
    importText.value = ''
    importDrafts.delete(preview.unitId)
    try {
      await Promise.all([loadWords(), loadUnits()])
    } catch {
      if (unitId.value === preview.unitId)
        importStatus.value = '已发布，列表没有刷新。请重新读取词库，不要重复提交。'
      return
    }
    if (unitId.value === preview.unitId && !importText.value) {
      importStatus.value = '已发布 ' + result.count + ' 条单词。'
    }
  } catch (e) {
    if (unitId.value === preview.unitId && importText.value === content)
      importStatus.value = e instanceof Error ? e.message : '发布失败'
  } finally {
    importBusy.value = false
  }
}
async function rollbackImport() {
  if (!unitId.value || importBusy.value || saveWordPending.value) return
  importBusy.value = true
  const selected = unitId.value
  try {
    const key = 'wq-rollback:' + session.user?.id + ':' + selected
    const unresolved = sessionStorage.getItem(key)
    const batch: Awaited<ReturnType<typeof latestImport>> = unresolved
      ? JSON.parse(unresolved)
      : await latestImport(selected)
    if (unitId.value !== selected) return
    if (!batch.revision) {
      importStatus.value = '当前单元没有可撤销的批次。'
      return
    }
    const stamp = batch.publishedAt ? new Date(batch.publishedAt).toLocaleString('zh-CN') : ''
    if (
      !confirm(
        (unresolved ? '上次结果待确认。仅核对并重试批次 ' : '撤销批次 ') +
          batch.revision +
          '（' +
          stamp +
          '，共 ' +
          batch.count +
          ' 个词）？学习记录将保留。',
      )
    )
      return
    const savedReview = JSON.stringify(batch)
    sessionStorage.setItem(key, savedReview)
    if (sessionStorage.getItem(key) !== savedReview) {
      importStatus.value = '本标签无法记住待核对的批次，尚未撤销。请检查浏览器存储后重试。'
      return
    }
    const result = await rollbackWordImport(selected, batch.revision).catch((reason) => {
      if (
        reason instanceof AdminRequestError &&
        reason.message.includes('保留这些编辑') &&
        confirm('本批次中另有人工编辑。保留这些词并撤销其余未改内容？')
      )
        return rollbackWordImport(selected, batch.revision!, true)
      if (reason instanceof AdminRequestError && [400, 404].includes(reason.status))
        sessionStorage.removeItem(key)
      throw reason
    })
    sessionStorage.removeItem(key)
    if (unitId.value === selected) {
      wordPreview.value = null
      try {
        await Promise.all([loadWords(), loadUnits()])
      } catch {
        if (unitId.value === selected) importStatus.value = '该批次已撤销，列表没有刷新，请重新读取。'
        return
      }
      if (unitId.value === selected)
        importStatus.value =
          '已撤销批次 ' +
          result.revision +
          '，共 ' +
          result.count +
          ' 个词。' +
          (result.preserved?.length ? '保留人工编辑 · ' + result.preserved.join('、') : '')
    }
  } catch (error) {
    if (unitId.value === selected) importStatus.value = error instanceof Error ? error.message : '撤销失败'
  } finally {
    importBusy.value = false
  }
}

const loading = ref(false)
const error = ref('')
const message = ref('')

const tbFormInput = ref<HTMLInputElement | null>(null)
const tbForm = ref<Textbook>({
  id: '',
  name: '',
  publisher: '',
  grade: 3,
  volume: '上册',
})
const unitFormInput = ref<HTMLInputElement | null>(null)
const unitForm = ref<Unit>({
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

// Treat replacing a form separately from editing its fields. Async replies
// only acknowledge the values that were actually submitted.
const bookFields = (form: Textbook) =>
  JSON.stringify([form.id, form.name, form.publisher, form.grade, form.volume])
const unitFields = (form: Unit) =>
  JSON.stringify([form.id, form.textbookId, form.title, form.order, form.free])
let savedBook = bookFields(tbForm.value)
let savedUnit = unitFields(unitForm.value)
watch(tbForm, form => { savedBook = bookFields(form) }, { flush: 'sync' })
watch(unitForm, form => { savedUnit = unitFields(form) }, { flush: 'sync' })
const dirtyBook = () => bookFields(tbForm.value) !== savedBook
const dirtyUnit = () => unitFields(unitForm.value) !== savedUnit
function replaceEditor(level: 'book' | 'unit' | 'both') {
  const dirty = (level !== 'unit' && dirtyBook()) || (level !== 'book' && dirtyUnit())
  return !dirty || confirm('还有未保存的教材或单元修改，确定放弃这些修改吗？')
}
function selectScope(event: Event, isUnit: boolean) {
  const input = event.target as HTMLSelectElement
  const selected = isUnit ? unitId : textbookId
  if (selected.value === input.value) return
  if (replaceEditor(isUnit ? 'unit' : 'both')) selected.value = input.value
  else input.value = selected.value
}

function newEntryId() {
  if (!globalThis.crypto?.getRandomValues) {
    error.value = '当前浏览器不能生成编号，请换用支持的浏览器重试。'
    return ''
  }
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), value =>
    value.toString(16).padStart(2, '0'),
  ).join('')
}

let editRevision = 0
watch(
  wordForm,
  () => {
    editRevision++
  },
  { deep: true, flush: 'sync' },
)

async function loadTextbooks() {
  textbooks.value = await fetchTextbooks()
  if (!textbooks.value.some((book) => book.id === textbookId.value)) {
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
  const next = await fetchUnits(textbookId.value).catch((reason) => {
    if (request === unitRequest) throw reason
    return []
  })
  if (request !== unitRequest) return
  units.value = next
  if (!units.value.find((u) => u.id === unitId.value)) {
    unitId.value = units.value[0]?.id || ''
  }
}

async function loadWords(target = wordPage.value) {
  const request = ++wordRequest
  loadingWords.value = false
  if (!unitId.value) {
    waitingForSearch.value = false
    words.value = []
    wordTotal.value = 0
    return
  }
  loadingWords.value = true
  try {
    const res = await fetchWords({
      unitId: unitId.value,
      q: wordQ.value.trim() || undefined,
      page: target,
      pageSize: wordPageSize,
    })
    if (request !== wordRequest) return
    wordPage.value = target
    words.value = res.items
    wordTotal.value = res.total
    waitingForSearch.value = false
    rebaseEditor()
  } catch (reason) {
    if (request === wordRequest) throw reason
  } finally {
    if (request === wordRequest) loadingWords.value = false
  }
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

watch(
  textbookId,
  async (selected) => {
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
  },
  { flush: 'sync' },
)

const drafts = new Map<string, { form: Word; initial?: Word }>()
function dirtyWord() {
  return (['spelling', 'meaning', 'example', 'phonetic'] as const).some(
    (k) => wordForm.value[k] !== (original.value?.[k] ?? ''),
  )
}
function canLeaveEditor() {
  return !session.isLoggedIn ||
    (!dirtyBook() && !dirtyUnit() && !dirtyWord() && !drafts.size && !importText.value && !importDrafts.size) ||
    confirm('仍有未保存的词库编辑，离开后将丢失。确定离开？')
}
onScopeDispose(session.guardLogout(canLeaveEditor))
onBeforeRouteLeave(canLeaveEditor)
function suggest(isUnit: boolean) {
  if (!replaceEditor(isUnit ? 'unit' : 'book')) return
  const uuid = newEntryId()
  if (!uuid) return
  const id = (isUnit ? 'unit' : 'book') + '-' + uuid.slice(0, 12)
  if (isUnit)
    unitForm.value = {
      id,
      textbookId: textbookId.value,
      order: Math.max(0, ...units.value.map((u) => u.order)) + 1,
      title: '',
      free: true,
    }
  else tbForm.value = { id, name: '', publisher: '', grade: 3, volume: '上册' }
}
watch(
  unitId,
  async (selected, previous) => {
    if (previous) {
      if (dirtyWord()) drafts.set(previous, { form: { ...wordForm.value }, initial: original.value })
      else drafts.delete(previous)
    }
    if (previous && importText.value) importDrafts.set(previous, importText.value)
    else if (previous) importDrafts.delete(previous)
    importText.value = importDrafts.get(selected) || ''
    importDrafts.delete(selected)
    wordPreview.value = null
    importStatus.value = ''
    words.value = []
    wordTotal.value = 0
    wordPage.value = 1
    wordQ.value = ''
    unitForm.value = { id: '', textbookId: textbookId.value, title: '', order: 1, free: true }
    resetWordForm()
    const resume = drafts.get(selected)
    if (resume) {
      original.value = resume.initial
      wordForm.value = resume.form
      drafts.delete(selected)
      message.value = '已恢复本单元的临时编辑。'
    }
    error.value = ''
    try {
      await loadWords()
    } catch (e) {
      if (selected === unitId.value) error.value = e instanceof Error ? e.message : '加载失败'
    }
  },
  { flush: 'sync' },
)

onMounted(refresh)

function editTextbook(t: Textbook) {
  if (!replaceEditor(textbookId.value === t.id ? 'book' : 'both')) return
  textbookId.value = t.id
  tbFormInput.value?.focus()
  tbForm.value = {
    expectedVersion: t.expectedVersion,
    id: t.id,
    name: t.name,
    publisher: t.publisher,
    grade: t.grade,
    volume: t.volume,
  }
}

function editUnit(u: Unit) {
  if (!replaceEditor('unit')) return
  unitId.value = u.id
  unitFormInput.value?.focus()
  unitForm.value = {
    expectedVersion: u.expectedVersion,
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
  const latest = words.value.find((w) => w.id === old.id)
  if (!latest) return
  const fields = ['spelling', 'meaning', 'phonetic', 'example'] as const
  if (fields.every((k) => latest[k] === old[k])) return
  const draft = wordForm.value
  const collision = fields.some((k) => old[k] !== latest[k] && draft[k] !== old[k] && draft[k] !== latest[k])
  if (collision) {
    error.value = '该词已被改动。已保留你的草稿，请在列表核对并重新选中最新版本后再修改。'
    return
  }
  for (const key of fields) if (draft[key] === old[key]) draft[key] = latest[key]
  draft.expectedVersion = latest.expectedVersion
  original.value = { ...latest }
  message.value = '已读取最新词条，保留了不冲突的编辑。请核对后再保存。'
}

function copyWord() {
  const { spelling, meaning, unitId, example, phonetic } = wordForm.value
  original.value = undefined
  wordForm.value = { spelling, meaning, unitId, example, phonetic, id: '' }
  wordFormInput.value?.focus()
}
function editWord(w: Word) {
  if (dirtyWord() && !confirm('放弃当前编辑并打开另一词条？')) return
  error.value = ''
  original.value = { ...w }
  wordForm.value = { ...w }
  wordFormInput.value?.focus()
}

function clearEditor() {
  if (!dirtyWord() || confirm('确定放弃未保存的修改，清空单词表单吗？')) resetWordForm()
}
function resetWordForm() {
  original.value = undefined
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
    const editor = tbForm.value
    const sent = bookFields(editor)
    const stored = await upsertTextbook({ ...editor, grade: Number(editor.grade) })
    if (editor === tbForm.value) {
      editor.expectedVersion = stored.expectedVersion
      savedBook = sent
      message.value = dirtyBook() ? '已保存之前的教材信息，后来的修改还没保存。' : '教材已保存'
    }
    await refresh()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败'
  } finally {
    saveTextbookPending.value = false
  }
}

const removing = ref(false)
const writing = computed(() => removing.value || readOnly.value || saveTextbookPending.value ||
  saveUnitPending.value || saveWordPending.value || importBusy.value || loading.value)

async function removeTextbook(id: string) {
  const tb = textbooks.value.find(item => item.id === id)
  if (!tb || tb.locked || tb._count?.units || writing.value) return
  const warning = textbookId.value === id && (dirtyBook() || dirtyUnit())
    ? '未保存的教材和单元编辑也将丢失。' : ''
  if (!confirm(`确认删除空教材「${tb.name}」（编号 ${id}）？${warning}`)) return
  error.value = ''
  message.value = ''
  removing.value = true
  try {
    await deleteTextbook(id, tb.expectedVersion)
    message.value = '教材已删除'
    if (textbookId.value === id) textbookId.value = ''
    await refresh()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '删除失败'
  } finally {
    removing.value = false
  }
}

const saveUnitPending = ref(false)

async function saveUnit() {
  if (saveUnitPending.value || !textbookId.value || unitForm.value.textbookId !== textbookId.value) return
  message.value = ''
  error.value = ''
  saveUnitPending.value = true
  try {
    const editor = unitForm.value
    const sent = unitFields(editor)
    const payload = {
      ...editor,
      textbookId: unitForm.value.textbookId || textbookId.value,
      order: Number(unitForm.value.order),
    }
    const saved = await upsertUnit(payload)
    if (unitForm.value === editor && editor.id === saved.id) {
      editor.expectedVersion = saved.expectedVersion
      savedUnit = sent
      message.value = dirtyUnit() ? '已保存之前的单元信息，后来的修改还没保存。' : '单元已保存'
    }
    if (textbookId.value !== payload.textbookId) return
    try { await loadUnits() } catch {
      if (textbookId.value === payload.textbookId) error.value = '单元已保存，列表尚未刷新。请重新读取，无需重复提交。'
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败'
  } finally {
    saveUnitPending.value = false
  }
}

async function removeUnit(id: string) {
  const unit = units.value.find(item => item.id === id)
  if (!unit || unit.locked || unit._count?.words || writing.value) return
  const hasDraft = drafts.has(id) || importDrafts.has(id) ||
    (unitId.value === id && (dirtyUnit() || dirtyWord() || importText.value))
  const warning = hasDraft ? '此单元还有未保存的编辑或导入草稿，删除后将丢失。' : ''
  if (!confirm(`确认删除空单元「${unit.title}」（编号 ${id}）？${warning}`)) return
  error.value = ''
  message.value = ''
  removing.value = true
  try {
    await deleteUnit(id, unit.expectedVersion)
    message.value = '单元已删除'
    if (unitId.value === id) unitId.value = ''
    drafts.delete(id)
    importDrafts.delete(id)
    await loadUnits()
    await loadWords()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '删除失败'
  } finally {
    removing.value = false
  }
}

const saveWordPending = ref(false)

async function saveWord() {
  const selected = unitId.value
  if (
    readOnly.value ||
    importBusy.value ||
    saveWordPending.value ||
    !selected ||
    wordForm.value.unitId !== selected
  )
    return
  if (
    original.value &&
    original.value.meaning !== wordForm.value.meaning &&
    !confirm('这是同一含义的校对吗？旧记录会保留。新含义请取消并另建词条。')
  )
    return
  const editor = wordForm.value
  if (!editor.id && !editor.requestId) {
    const requestId = newEntryId()
    if (!requestId) return
    editor.requestId = requestId
  }
  const submitted = { ...editor, id: editor.id || undefined }
  delete submitted.location
  const revision = editRevision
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
      original.value = { ...saved }
      wordForm.value.expectedVersion = saved.expectedVersion
      message.value = '上一次修改已保存，当前编辑的内容还没有保存。'
    }
    try {
      await Promise.all([loadWords(), loadUnits()])
    } catch {
      if (selected === unitId.value) error.value = '单词已写入，列表尚未刷新。请重读列表，无需重复保存。'
    }
  } catch (e) {
    if (selected === unitId.value) error.value = e instanceof Error ? e.message : '保存失败'
  } finally {
    saveWordPending.value = false
  }
}

async function removeWord(id: string) {
  const selected = unitId.value
  const word = words.value.find(item => item.id === id)
  if (!word || writing.value) return
  const note = wordForm.value.id === id && dirtyWord() ? '未保存的单词修改也将丢失。' : ''
  if (!confirm(`确认删除「${word.spelling} · ${word.meaning}」？已有关联学习记录的词会保留。${note}`)) return
  error.value = ''
  message.value = ''
  removing.value = true
  try {
    await deleteWord(id, word.expectedVersion)
    if (selected !== unitId.value) return
    if (wordForm.value.id === id) resetWordForm()
    message.value = '单词已删除'
    if (words.value.length === 1 && wordPage.value > 1) wordPage.value--
    await Promise.all([loadWords(), loadUnits()])
  } catch (e) {
    if (selected === unitId.value) error.value = e instanceof Error ? e.message : '删除失败'
  } finally {
    removing.value = false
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
  if (loadingWords.value || waitingForSearch.value) return
  const selected = unitId.value
  error.value = ''
  try {
    await loadWords(Math.max(1, wordPage.value + delta))
  } catch (e) {
    if (selected === unitId.value) error.value = e instanceof Error ? e.message : '翻页失败，请重试'
  }
}
</script>

<template>
  <div :aria-busy="removing" :inert="removing">
    <div class="page-head">
      <div>
        <h1>词库管理</h1>
        <p v-if="readOnly" role="status">教研校对模式 · 可查询、预览、导出，正式发布请交由运营审核。</p>
        <div class="toolbar">
          <input
            type="search"
            v-model="searchAll"
            aria-label="跨册查找"
            placeholder="检索全部教材"
            @input="cancelSearch"
            @keyup.enter="find"
          />
          <button class="btn line" @click="find">跨册查找</button>
          <button class="btn line" @click="exportBooks">导出校对快照</button>
        </div>
        <p v-for="w in results" :key="w.id">
          {{ w.location }} · {{ w.spelling }} · {{ w.meaning }} · {{ w.id }}
        </p>
        <p>选择教材和单元可查看单词，点击「编辑」修改内容。</p>
      </div>
    </div>
    <p v-if="error" style="position: sticky; top: 68px; background: white; z-index: 6" class="err" role="alert">
      {{ error }}
    </p>
    <p
      v-if="message"
      style="position: sticky; top: 113px; background: white; z-index: 6"
      class="ok"
      role="status"
    >
      {{ message }}
    </p>
    <p v-if="loading" class="hint">加载中…</p>

    <div class="panel" style="margin-bottom: 14px">
      <div class="toolbar">
        <strong>教材</strong
        ><button v-if="!readOnly" class="btn ghost" @click="suggest(false)">新增教材 · 自动编号</button>
        <select :value="textbookId" @change="selectScope($event, false)" aria-label="选择教材">
          <option disabled value="">选择教材</option>
          <option v-for="t in textbooks" :key="t.id" :value="t.id">
            {{ t.name }}（{{ t._count?.units ?? 0 }} 单元）
          </option>
        </select>
      </div>
      <form class="form-grid" :inert="readOnly" id="editor-tbForm" @submit.prevent="saveTextbook">
        <label
          >ID<input :disabled="!!tbForm.expectedVersion" v-model.trim="tbForm.id" maxlength="128" required
        /></label>
        <label>名称<input ref="tbFormInput" v-model.trim="tbForm.name" required /></label>
        <label>出版社<input v-model="tbForm.publisher" /></label>
        <label
          >年级<input v-model.number="tbForm.grade" required min="1" max="9" step="1" type="number"
        /></label>
        <label>册别<input v-model="tbForm.volume" /></label>
      </form>
      <button v-if="!readOnly" class="btn" type="submit" form="editor-tbForm" :disabled="saveTextbookPending">
        保存教材
      </button>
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
            <tr v-for="t in textbooks" :key="t.id" style="cursor: pointer" @click="editTextbook(t)">
              <td>{{ t.id }}</td>
              <td>{{ t.name }}</td>
              <td>{{ t.grade }}{{ t.volume }}</td>
              <td>
                <button class="btn ghost sm" type="button" @click.stop="editTextbook(t)">编辑</button>
                <button
                  class="btn danger sm"
                  type="button"
                  :disabled="writing || t.locked || (t._count?.units ?? 0) > 0"
                  :title="(t._count?.units ?? 0) > 0 ? '请先移除下属单元' : '删除'"
                  v-if="!readOnly"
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
        <strong>单元</strong
        ><button v-if="!readOnly" class="btn ghost" :disabled="!textbookId" @click="suggest(true)">
          新增单元 · 自动编号
        </button>
        <select :value="unitId" @change="selectScope($event, true)" aria-label="选择单元">
          <option disabled value="">选择单元</option>
          <option v-for="u in units" :key="u.id" :value="u.id">
            {{ u.title }}（{{ u._count?.words ?? 0 }} 词）
          </option>
        </select>
      </div>
      <form class="form-grid" :inert="readOnly" id="editor-unitForm" @submit.prevent="saveUnit">
        <label
          >ID<input :disabled="!!unitForm.expectedVersion" v-model.trim="unitForm.id" maxlength="128" required
        /></label>
        <label>标题<input ref="unitFormInput" v-model.trim="unitForm.title" required /></label>
        <label>顺序<input v-model.number="unitForm.order" required min="1" step="1" type="number" /></label>
      </form>
      <button
        v-if="!readOnly"
        class="btn"
        type="submit"
        form="editor-unitForm"
        :disabled="saveUnitPending || !textbookId"
      >
        保存单元
      </button>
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
            <tr v-for="u in units" :key="u.id" style="cursor: pointer" @click="editUnit(u)">
              <td>{{ u.id }}</td>
              <td>{{ u.title }}</td>
              <td>{{ u.order }}</td>

              <td>
                <button class="btn ghost sm" type="button" @click.stop="editUnit(u)">编辑</button>
                <button
                  class="btn danger sm"
                  type="button"
                  :disabled="writing || u.locked || (u._count?.words ?? 0) > 0"
                  :title="(u._count?.words ?? 0) > 0 ? '请先移除下属单词' : '删除'"
                  v-if="!readOnly"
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
          aria-label="单元内搜词"
          v-model="wordQ"
          placeholder="搜索拼写 / 释义 / 音标"
          @keyup.enter="searchWords"
        />
        <button class="btn ghost sm" type="button" @click="searchWords">搜索</button>
        <span class="hint" role="status">
          {{ loadingWords ? '正在读取单词…' : waitingForSearch ? '条件已更改，请按回车或点搜索' : '共 ' + wordTotal + ' 个词' }}
        </span>
      </div>
      <details v-if="unitId" class="word-import">
        <summary>批量导入与发布预览</summary>
        <p>
          从表格粘贴最多 100
          行，列顺序为单词、中文释义、音标、例句。拼写和大小写相同才视为更正。换词请另建新编号。
        </p>
        <p class="hint">
          第五列可指定词号或“新增”。空白沿用同义项的值，填 [清空] 可移除原值。换义时旧例句和音标不会自动沿用。
        </p>
        <p :class="importText.length > 48000 ? 'err' : 'hint'">
          {{ importText.length }} / 48000 字 · 超出时请在完整词条之间拆分，保留首行表头。
        </p>
        <textarea
          v-model="importText"
          :disabled="importBusy"
          rows="5"
          aria-label="批量词表"
          placeholder="从表格复制单元格后粘贴到这里"
        ></textarea>
        <button
          class="btn line"
          type="button"
          :disabled="importBusy || importText.length > 48000 || !importText.trim()"
          @click="previewImport"
        >
          预览
        </button>
        <button
          v-if="!readOnly"
          class="btn line"
          type="button"
          :disabled="importBusy || !unitId"
          @click="rollbackImport"
        >
          撤销上一次批量发布
        </button>
        <p role="status">{{ importStatus }}</p>
        <div v-if="wordPreview">
          <strong>{{ wordPreview.title }} · {{ wordPreview.rows.length }} 条</strong>
          <p>
            新增 {{ totals.fresh }} · 更正 {{ totals.renew }} · 未变 {{ totals.unchanged }} · 待选择
            {{ totals.conflicts }}
          </p>
          <select aria-label="预览筛选" v-model="filter">
            <option value="all">全部</option>
            <option value="edited">仅变化</option>
            <option value="issue">疑问或缺素材</option>
          </select>
          <p class="hint" role="status">当前筛选显示 {{ previewRows.length }} / {{ wordPreview.rows.length }} 条。发布范围仍为整批。</p>
          <p class="hint" v-if="!previewRows.length">没有符合当前筛选的词条。</p>
          <ol>
            <li v-for="row in previewRows" :key="row.number || row.after.spelling" :value="row.number">
              <strong>第 {{ row.number }} 行 · {{ row.needsChoice ? '待选择' : row.changed === false ? '未变' : row.before ? '更正' : '新增' }} · {{ row.after.spelling }}</strong>
              <div v-if="row.needsChoice" class="err">
                有同名词。请在第五列填写词号或“新增”后再预览。<span
                  v-for="c in row.candidates"
                  :key="c.id"
                  >{{ c.id }} · {{ c.meaning }}　</span
                >
              </div>
              <div v-if="row.media" class="hint">
                {{ row.media.checkSentence ? '需核对词形' : '' }}
                {{ row.media.audio ? '词音可用' : '无打包词音' }} ·
                {{ row.after.example ? (row.media.exampleAudio ? '例句可听' : '无例句录音') : '未提供例句' }}
                <span v-if="row.after.example"> · {{ row.media.translation || '暂无译句' }}</span>
                <strong v-if="row.previousMedia?.exampleAudio && !row.media.exampleAudio"
                  >将失去原例句录音</strong
                >
                <audio
                  v-if="row.media.audio"
                  :src="clipUrl(row.media.audio)"
                  controls
                  preload="none"
                  :aria-label="`试听词音 · ${row.after.spelling} · ${wordPreview.title} · 第 ${row.number} 行`"
                />
                <audio
                  v-if="row.media.exampleAudio"
                  :src="clipUrl(row.media.exampleAudio)"
                  controls
                  preload="none"
                  :aria-label="`试听例句 · ${row.after.spelling} · ${wordPreview.title} · 第 ${row.number} 行`"
                />
              </div>
              <div v-if="row.before">
                原释义：{{ row.before.meaning }} · {{ row.before.phonetic }} · {{ row.before.example }}
              </div>
              <div>{{ row.needsChoice ? '待核对' : '本次内容' }}　{{ row.after.meaning }}<span v-if="row.after.phonetic"> · {{ row.after.phonetic }}</span><span v-if="row.after.example"> · {{ row.after.example }}</span></div>
            </li>
          </ol>
          <button
            v-if="!readOnly"
            class="btn"
            type="button"
            :disabled="importBusy || !!totals.conflicts || totals.unchanged === wordPreview.rows.length"
            @click="publishImport"
          >
            确认发布到当前单元
          </button>
        </div>
      </details>

      <p v-if="original" class="hint">
        更换拼写请另建词条。<button class="btn line" @click="copyWord">复制为新词</button>
      </p>
      <form class="form-grid" :inert="readOnly" id="editor-wordForm" @submit.prevent="saveWord">
        <label
          >ID（可空）<input
            :disabled="!unitId || !!original"
            v-model.trim="wordForm.id"
            maxlength="128"
            placeholder="留空自动生成"
        /></label>
        <label
          >拼写<input
            :disabled="!unitId"
            ref="wordFormInput"
            maxlength="80"
            v-model.trim="wordForm.spelling"
            required
        /></label>
        <label>音标<input :disabled="!unitId" v-model="wordForm.phonetic" /></label>
        <label>释义<input :disabled="!unitId" v-model.trim="wordForm.meaning" required /></label>
        <label class="full">例句<input :disabled="!unitId" v-model="wordForm.example" /></label>
      </form>
      <div class="toolbar">
        <button
          v-if="!readOnly"
          class="btn"
          type="submit"
          form="editor-wordForm"
          :disabled="saveWordPending || importBusy || !unitId"
        >
          保存单词
        </button>
        <button class="btn ghost" type="button" @click="clearEditor">清空表单</button>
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
            <tr v-for="w in words" :key="w.id" style="cursor: pointer" @click="editWord(w)">
              <td>{{ w.spelling }}</td>
              <td>{{ w.phonetic }}</td>
              <td>{{ w.meaning }}</td>
              <td>{{ w.example }}</td>
              <td style="white-space: nowrap">
                <button class="btn ghost sm" type="button" @click.stop="editWord(w)">编辑</button>
                <button class="btn danger sm" type="button" v-if="!readOnly" :disabled="writing" @click.stop="removeWord(w.id)">
                  删除
                </button>
              </td>
            </tr>
            <tr v-if="!words.length">
              <td colspan="5" class="hint">
                {{ !unitId ? '请先选择单元' : loadingWords ? '正在读取…' : waitingForSearch ? '等待查询' :
                  error ? '尚未读取到列表，可重新搜索。' : wordQ.trim() ? '没有符合条件的单词' : '当前单元暂无单词' }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="pager">
        <button class="btn ghost sm" type="button" :disabled="loadingWords || waitingForSearch || wordPage <= 1" @click="changeWordPage(-1)">
          上一页
        </button>
        <span>第 {{ wordPage }} 页</span>
        <button
          class="btn ghost sm"
          type="button"
          :disabled="loadingWords || waitingForSearch || wordPage * wordPageSize >= wordTotal"
          @click="changeWordPage(1)"
        >
          下一页
        </button>
      </div>
    </div>
  </div>
</template>
