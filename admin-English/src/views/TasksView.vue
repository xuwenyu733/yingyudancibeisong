<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { deleteTask, fetchTasks, upsertTask } from '../api'
import { useSessionStore } from '../stores/session'
import { useEditorChanges } from '../useEditorChanges'
import type { TaskDef } from '../types'

const session = useSessionStore()
const rows = ref<TaskDef[]>([])
const error = ref('')
const message = ref('')
const empty = (): TaskDef => ({
  id: '',
  key: '',
  title: '',
  desc: '',
  metric: 'attempts',
  target: 1,
  reward: 10,
  sort: 0,
  active: true,
})

const form = ref(empty())
const { dirty, mayDiscard } = useEditorChanges(form)
const changed = computed(() => editing.value && !loading.value && !stale.value &&
  !rows.value.some(row => row.id === form.value.id && row.expectedVersion === form.value.expectedVersion))
const targetLimit = computed(() => form.value.metric === 'review_correct' ? 40 : 70)
const unreachable = computed(() => form.value.active && form.value.target > targetLimit.value)
const editing = ref(false)
const search = ref('')
const state = ref('')
const filtered = computed(() => rows.value.filter(row =>
  (!state.value || String(row.active) === state.value) &&
  [row.id, row.title, row.key].some(value => value.toLowerCase().includes(search.value.trim().toLowerCase())),
))
const conflict = computed(() => {
  const { id, key } = form.value
  if (!editing.value && id && rows.value.some(row => row.id === id)) return '编号已使用，请从列表选择编辑或更换编号。'
  if (key && rows.value.some(row => row.key === key && (!editing.value || row.id !== id))) return '任务标识已使用，请选择另一个标识。'
  return ''
})
const exampleNew = ref(10)
const exampleReview = ref(5)
const estimate = computed(() => {
  const { metric, target } = form.value
  const n = exampleNew.value, r = exampleReview.value
  if (!Number.isInteger(n) || !Number.isInteger(r) || n < 1 || n > 30 || r < 0 || r > 40)
    return '请填写 1 至 30 个新词和 0 至 40 道复习题。'
  if (!Number.isInteger(target) || target < 1) return '请先填写任务目标。'
  const capacity = (metric === 'review_correct' ? 0 : n) + r
  const gap = target - capacity
  const suffix = gap > 0 ? '即使全做对也还差 ' + gap + ' 题。' :
    metric === 'attempts' ? '做满 ' + target + ' 道就能达标，答错也计入。' :
      '至少要答对 ' + target + ' 道' + (metric === 'review_correct' ? '复习' : '') + '题。'
  return '当天最多可计 ' + capacity + ' 题。' + suffix
})
const rewardTotal = computed(() => rows.value.reduce((sum, row) =>
  sum + (row.active && !(editing.value && row.id === form.value.id) ? row.reward : 0),
  form.value.active && Number.isInteger(form.value.reward) ? form.value.reward : 0))

const stale = ref(false)
const loading = ref(false)
function clear() {
  editing.value = false
  form.value = empty()
}
async function load() {
  if (loading.value) return
  loading.value = true
  error.value = ''
  try {
    rows.value = await fetchTasks()
    stale.value = false
  } catch {
    rows.value = []
    stale.value = true
    error.value = '列表暂时无法刷新，请只重试读取，无需重复保存。'
  } finally {
    loading.value = false
  }
}
onMounted(load)

const editorInput = ref<HTMLInputElement | null>(null)

function edit(row: TaskDef) {
  if (savePending.value || loading.value || stale.value || !mayDiscard()) return
  error.value = ''
  message.value = ''
  editing.value = true
  editorInput.value?.focus()
  form.value = { ...row, metric: row.metric === 'study_count' ? 'attempts' : row.metric }
}

const savePending = ref(false)

async function save() {
  if (savePending.value || stale.value || loading.value || changed.value || conflict.value || unreachable.value) return
  if (!session.isSuper) return
  message.value = ''
  savePending.value = true
  try {
    const { id, title, key, metric, desc, expectedVersion, active } = form.value
    await upsertTask({
      mode: editing.value ? 'edit' : 'create',
      id, title, key, metric, desc, expectedVersion, active,
      target: Number(form.value.target),
      reward: Number(form.value.reward),
      sort: Number(form.value.sort),
    })
    message.value = '任务已保存'
    clear()
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败'
  } finally {
    savePending.value = false
  }
}

async function remove(row: TaskDef) {
  if (!session.isSuper || savePending.value || stale.value || loading.value || row.locked) return
  const { id, expectedVersion } = row
  const note = editing.value && form.value.id === id && dirty() ? '未保存的修改也将丢失。' : ''
  if (!confirm(`确认删除任务「${row.title}」（编号 ${id}）？${note}内置任务或已有领奖记录的任务请改为停用。`)) return
  message.value = ''
  error.value = ''
  try {
    savePending.value = true
    await deleteTask(id, expectedVersion)
    if (editing.value && form.value.id === id) clear()
    message.value = '已删除'
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '删除失败，请重试'
  } finally {
    savePending.value = false
  }
}
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1>每日任务</h1>
        <p>{{ session.isSuper ? '可添加、编辑和删除' : '只读（超管可编辑）' }}</p>
      </div>
    </div>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <button class="btn line" v-if="stale || (error && session.isSuper)" type="button" :disabled="loading || savePending" @click="load">重新读取列表</button>
    <p v-if="message" class="ok" role="status">{{ message }}</p>
    <p v-if="changed" class="err" role="alert">
      当前任务已被修改或移除。表单内容仍在，请先复制需要保留的修改，再从列表重新选择。
    </p>

    <div v-if="session.isSuper" class="panel" style="margin-bottom: 14px">
      <form :inert="savePending || loading || stale" class="form-grid" id="editor-form" @submit.prevent="save">
        <label>ID<input v-model.trim="form.id" maxlength="128" :disabled="editing" required /></label>
        <label>任务标识<input v-model.trim="form.key" maxlength="128" required /></label>
        <label>标题<input ref="editorInput" v-model.trim="form.title" maxlength="120" required /></label>
        <label
          >进度按什么计算
          <select v-model="form.metric" required>
            <option value="attempts">完成练习题数</option>
            <option value="correct">答对题数</option>
            <option value="review_correct">复习答对题数</option>
          </select>
        </label>
        <div class="full">
          <p v-if="conflict" role="alert" class="err">{{ conflict }}</p>
          <strong>任务预估</strong>
          <p class="hint">
            只统计正式作答，不计单元测试与超额巩固。{{
              form.metric === 'review_correct'
                ? '只计复习答对。学过的词不足目标时可重复计数，词量充足后按不同词计。学过第一个词后才能开始复习。'
                : form.metric === 'attempts' ? '新词、复习都算，按完成题数计算。' : '新词、复习都算，按答对题数计算。'
            }}
          </p>
          <p role="alert" class="err" v-if="unreachable">
            该指标每天最多计入 {{ targetLimit }} 题。请降低目标，或将「启用」改为「否」保存草稿。
          </p>
          <p v-else-if="form.target > targetLimit" class="hint">
            可保存停用草稿，启用前请将目标降到 {{ targetLimit }} 题以内。
          </p>
        </div>
        <label
          >目标<input v-model.number="form.target" required min="1" max="2147483647" step="1" type="number"
        /></label>
        <label
          >奖励<input v-model.number="form.reward" required min="0" max="2147483647" step="1" type="number"
        /></label>
        <label
          >排序<input v-model.number="form.sort" required type="number" min="-2147483648" max="2147483647" step="1"
        /></label>
        <label>
          启用
          <select v-model="form.active">
            <option :value="true">是</option>
            <option :value="false">否</option>
          </select>
        </label>
        <label class="full">描述<input v-model.trim="form.desc" maxlength="500" /></label>
        <p v-if="form.metric === 'review_correct'" class="hint full">领取前会按学过的词量显示复习计数说明，领过后显示任务描述。</p>
        <p v-if="form.reward === 0" class="hint full">完成该任务不会增加积分。</p>
        <p v-if="editing && form._count?.claims" class="hint full">
          已有 {{ form._count.claims }} 次领取。修改后已经领取的积分不变，未领取的按新条件计算。
        </p>
      </form>
      <details class="task-estimate">
        <summary>按家庭计划试算</summary>
        <div class="toolbar">
          <label>示例新词数 <input v-model.number="exampleNew" min="1" max="30" type="number"></label>
          <label>示例复习上限 <input v-model.number="exampleReview" min="0" max="40" type="number"></label>
        </div>
        <div role="status" data-capacity>
          <strong>{{ estimate }}</strong>
          <p class="hint">按可用词量充足、未调减新词估算。试算不会改变孩子的计划。</p>
          <p class="hint" v-if="!conflict && !stale && !changed && Number.isInteger(form.reward) && form.reward >= 0">
            如按当前设置保存，所有启用任务每日奖励合计 {{ rewardTotal }} 积分，不含签到与学习所得。
          </p>
        </div>
      </details>
      <button class="btn" type="submit" form="editor-form" :disabled="savePending || loading || stale || changed || !!conflict || unreachable">
        保存
      </button>
      <button v-if="editing" type="button" class="btn ghost" :disabled="savePending" @click="mayDiscard() && clear()">
        退出编辑
      </button>
    </div>

    <div class="panel">
      <div class="toolbar">
        <input v-model="search" aria-label="查找任务" placeholder="任务标题、编号或标识">
        <select v-model="state" aria-label="任务状态">
          <option value="">所有状态</option>
          <option value="true">已启用</option>
          <option value="false">已停用</option>
        </select>
        <span role="status">共 {{ filtered.length }} 项</span>
        <button v-if="search || state" class="btn ghost sm" type="button" @click="search = state = ''">清除筛选</button>
      </div>
      <div class="table-wrap" tabindex="0">
        <table>
          <thead>
            <tr>
              <th>顺序 · 标识</th>
              <th>标题</th>
              <th>指标</th>
              <th>目标</th>
              <th>奖励</th>
              <th>状态</th>
              <th v-if="session.isSuper"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="!filtered.length && !loading && !stale">
              <td :colspan="session.isSuper ? 7 : 6" class="hint">{{ rows.length ? '没有符合条件的任务，请调整筛选。' : '还没有任务。' }}</td>
            </tr>
            <tr v-for="row in filtered" :key="row.id">
              <td>{{ row.sort }} · {{ row.key }}<div class="hint">编号 {{ row.id }}</div></td>
              <td>{{ row.title }}</td>
              <td>
                {{
                  row.metric === 'review_correct'
                    ? '复习答对题数'
                    : row.metric === 'correct'
                      ? '答对题数'
                      : ['attempts', 'study_count'].includes(row.metric)
                        ? '完成练习题数'
                        : '请重新选择指标'
                }}
              </td>
              <td>{{ row.target }}</td>
              <td>{{ row.reward }}</td>
              <td>
                <span class="badge" :class="row.active ? 'on' : 'off'">
                  {{ row.active ? '启用' : '停用' }}
                </span>
              </td>
              <td v-if="session.isSuper" style="white-space: nowrap">
                <button
                  class="btn ghost sm"
                  type="button"
                  :disabled="savePending || loading || stale"
                  @click="edit(row)"
                >
                  编辑
                </button>
                <span v-if="row.locked" class="hint">内置或已领奖，请停用</span
                ><button
                  v-else
                  class="btn danger sm"
                  type="button"
                  :disabled="savePending || loading || stale"
                  @click="remove(row)"
                >
                  删
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<style scoped>
.task-estimate { padding: 12px 16px; margin-bottom: 14px; background: var(--bg); border-radius: 12px; }
.task-estimate summary { cursor: pointer; font-weight: 600; }
.task-estimate .toolbar { margin: 14px 0; }
.task-estimate input { max-width: 5.5rem; font: inherit; }
</style>
