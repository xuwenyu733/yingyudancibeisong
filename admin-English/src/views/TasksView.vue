<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { deleteTask, fetchTasks, upsertTask } from '../api'
import { useSessionStore } from '../stores/session'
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
const targetLimit = computed(() => form.value.metric === 'review_correct' ? 40 : 70)
const unreachable = computed(() => form.value.active && form.value.target > targetLimit.value)
const editing = ref(false)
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
  if (savePending.value || stale.value) return
  editing.value = true
  editorInput.value?.focus()
  form.value = { ...row, metric: row.metric === 'study_count' ? 'attempts' : row.metric }
}

const savePending = ref(false)

async function save() {
  if (savePending.value || stale.value || loading.value || unreachable.value) return
  if (!session.isSuper) return
  message.value = ''
  savePending.value = true
  try {
    await upsertTask({
      mode: editing.value ? 'edit' : 'create',
      ...form.value,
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

async function remove(id: string) {
  if (!session.isSuper || !confirm('确认删除？')) return
  error.value = ''
  try {
    savePending.value = true
    await deleteTask(id)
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
    <button class="btn line" v-if="stale" type="button" :disabled="loading" @click="load">重新读取列表</button>
    <p v-if="message" class="ok" role="status">{{ message }}</p>

    <div v-if="session.isSuper" class="panel" style="margin-bottom: 14px">
      <form :inert="savePending || loading || stale" class="form-grid" id="editor-form" @submit.prevent="save">
        <label>ID<input v-model.trim="form.id" :disabled="editing" required /></label>
        <label>任务标识<input v-model.trim="form.key" required /></label>
        <label>标题<input ref="editorInput" v-model.trim="form.title" required /></label>
        <label
          >进度按什么计算
          <select v-model="form.metric" required>
            <option value="attempts">完成练习题数</option>
            <option value="correct">答对题数</option>
            <option value="review_correct">复习答对题数</option>
          </select>
        </label>
        <div class="full">
          <strong>任务预估</strong>
          <p class="hint">
            只统计正式作答，不计单元测试与超额巩固。以每天 3 / 10 / 30 个新词为例，{{
              form.metric === 'review_correct'
                ? '只计答对的复习题'
                : '假设新词全对，至少还需复习 ' +
                  [3, 10, 30].map((n) => Math.max(0, form.target - n)).join(' / ') +
                  ' 题'
            }}。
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
          >排序<input v-model.number="form.sort" type="number" min="-2147483648" max="2147483647" step="1"
        /></label>
        <label>
          启用
          <select v-model="form.active">
            <option :value="true">是</option>
            <option :value="false">否</option>
          </select>
        </label>
        <label class="full">描述<input v-model="form.desc" /></label>
      </form>
      <button class="btn" type="submit" form="editor-form" :disabled="savePending || loading || stale || unreachable">
        保存
      </button>
      <button v-if="editing" type="button" class="btn ghost" :disabled="savePending" @click="clear">
        退出编辑
      </button>
    </div>

    <div class="panel">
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
            <tr v-for="row in rows" :key="row.id">
              <td>{{ row.sort }} · {{ row.key }}</td>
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
                  @click="remove(row.id)"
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
