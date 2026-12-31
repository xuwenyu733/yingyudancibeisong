<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { AdminRequestError } from '../api/http'
import { beijingTime } from '../beijing-time'
import { createAdmin, fetchAdmins, updateAdmin } from '../api'
import { useSessionStore } from '../stores/session'
import { roleLabels as roles, roleScope } from '../staff-scope'
import type { AdminUser } from '../types'

const session = useSessionStore()
const router = useRouter()
function validPassword(value: string) {
  const length = Array.from(value).length
  return !!value.trim() && length >= 15 && length <= 128
}
const requirements = '新密码应为 15 至 128 个字符，不能只包含空白。'
const rows = ref<AdminUser[]>([])
const listError = ref('')
const reading = ref(false)
let listVersion = 0
const error = ref('')
const message = ref('')
const form = ref({
  username: '',
  password: '',
  role: 'ADMIN' as 'ADMIN' | 'SUPER_ADMIN' | 'EDITOR' | 'SUPPORT',
})

const creating = ref(false)
const busyId = ref('')
async function changeRole(row: AdminUser, event: Event) {
  const field = event.target as HTMLSelectElement
  const role = field.value as AdminUser['role']
  field.value = row.role
  if (
    row.id === meId.value ||
    busyId.value ||
    !confirm('将 ' + row.username + ' 的岗位从' + roles[row.role] + '改为' + roles[role] + '？' + roleScope[role] + (row.enabled ? '原登录会失效。' : '账号将保持停用。'))
  )
    return
  busyId.value = row.id
  message.value = error.value = ''
  try {
    await updateAdmin(row.id, { role, expectedVersion: row.expectedVersion })
    message.value = '岗位已更新'
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '未能更新岗位'
    await load()
  } finally {
    busyId.value = ''
  }
}
const meId = computed(() => session.user?.id)

async function load() {
  const version = ++listVersion
  reading.value = true
  try {
    const latest = await fetchAdmins()
    if (version !== listVersion) return
    rows.value = latest
    listError.value = ''
  } catch {
    if (version !== listVersion) return
    rows.value = []
    listError.value = '管理员列表暂时无法读取。请先重新读取列表，避免重复操作。'
  } finally {
    if (version === listVersion) reading.value = false
  }
}

onMounted(load)

async function create() {
  if (creating.value || listError.value) return
  if (form.value.username.trim().length < 3) {
    error.value = '去掉首尾空格后，用户名至少要有 3 个字符。'
    document.querySelector<HTMLInputElement>('#admin-create input')?.focus()
    return
  }
  if (!validPassword(form.value.password)) {
    error.value = requirements
    return
  }
  if (form.value.role === 'SUPER_ADMIN' &&
    !confirm('确认创建超级管理员「' + form.value.username.trim() + '」？' + roleScope.SUPER_ADMIN)) return
  creating.value = true
  message.value = ''
  error.value = ''
  try {
    await createAdmin({ ...form.value, username: form.value.username.trim() })
    message.value = '管理员已创建'
    form.value = { username: '', password: '', role: 'ADMIN' }
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '创建失败'
  } finally {
    form.value.password = ''
    creating.value = false
  }
}

async function toggle(row: AdminUser) {
  if (busyId.value || updatingPassword.value) return
  if (row.id === meId.value) {
    error.value = '不能禁用自己的账号'
    return
  }
  const impact = row.enabled ? '禁用后，原登录将失效。' : '启用后，可使用原有岗位登录。'
  if (!confirm(`确认${row.enabled ? '禁用' : '启用'}「${row.username}」的${roles[row.role]}账号吗？${impact}`)) return
  message.value = ''
  error.value = ''
  try {
    busyId.value = row.id
    await updateAdmin(row.id, { enabled: !row.enabled, expectedVersion: row.expectedVersion })
    message.value = row.enabled ? '已禁用' : '已启用'
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '操作失败'
    await load()
  } finally {
    busyId.value = ''
  }
}

const passwordDialog = ref<HTMLDialogElement | null>(null)
const selectedAdmin = ref<AdminUser | null>(null)
const newPassword = ref('')
const passwordError = ref('')
const updatingPassword = ref(false)

function concealPasswords() {
  form.value.password = newPassword.value = ''
}
function onVisibility() {
  if (document.hidden) concealPasswords()
}
onMounted(() => {
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', concealPasswords)
})
onUnmounted(() => {
  listVersion++
  document.removeEventListener('visibilitychange', onVisibility)
  window.removeEventListener('pagehide', concealPasswords)
})

function openPasswordDialog(row: AdminUser) {
  if (busyId.value || updatingPassword.value) return
  message.value = error.value = ''
  selectedAdmin.value = row
  passwordError.value = ''
  newPassword.value = ''
  passwordDialog.value?.showModal()
}

async function resetPassword() {
  if (!selectedAdmin.value || updatingPassword.value) return
  if (!validPassword(newPassword.value)) {
    passwordError.value = requirements
    return
  }
  const account = selectedAdmin.value.id
  updatingPassword.value = true
  passwordError.value = ''
  try {
    await updateAdmin(account, { password: newPassword.value, expectedVersion: selectedAdmin.value.expectedVersion })
    message.value = '密码已更新'
    passwordDialog.value?.close()
    if (account === meId.value) {
      session.logout()
      await router.replace({ path: '/login', query: { changed: '1' } })
    } else await load()
  } catch (e) {
    passwordError.value = e instanceof Error ? e.message : '修改失败，请重试'
    if (!(e instanceof AdminRequestError) || e.status !== 400) {
      selectedAdmin.value = null
      await load()
    }
  } finally {
    newPassword.value = ''
    updatingPassword.value = false
  }
}
</script>

<template>
  <div>
    <dialog
      ref="passwordDialog"
      class="password-dialog"
      aria-labelledby="password-heading"
      @close="newPassword = ''"
      @cancel="updatingPassword && $event.preventDefault()"
    >
      <form @submit.prevent="resetPassword">
        <h2 id="password-heading">{{ selectedAdmin ? '修改 ' + selectedAdmin.username + ' 的密码' : '请重新核对账号' }}</h2>
        <label
          >新密码<input
            type="password"
            v-model="newPassword"
            :disabled="updatingPassword || !selectedAdmin"
            required
            minlength="15"
            autocomplete="new-password"
            autofocus
            placeholder="15 至 128 个字符"
        /></label>
        <p class="hint" v-if="selectedAdmin?.id === meId">更新后请使用新密码重新登录。</p>
        <p v-else-if="selectedAdmin" class="hint">更新将结束该账号在其他设备的登录，你的账号不受影响。</p>
        <p v-if="passwordError" class="err" role="alert">{{ passwordError }}</p>
        <div class="toolbar">
          <button class="btn ghost" type="button" :disabled="updatingPassword" @click="passwordDialog?.close()">
            取消
          </button>
          <button class="btn" type="submit" :disabled="updatingPassword || !selectedAdmin">
            {{ updatingPassword ? '保存中…' : '保存密码' }}
          </button>
        </div>
      </form>
    </dialog>
    <div class="page-head">
      <div>
        <h1>管理员账号</h1>
        <p>不能停用当前账号。至少保留一名启用的超级管理员。</p>
      </div>
    </div>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <p v-if="message" class="ok" role="status">{{ message }}</p>
    <p v-if="listError" class="err" role="alert">
      {{ listError }}
      <button type="button" class="btn ghost sm" :disabled="reading" @click="load">重新读取列表</button>
    </p>

    <div class="panel" style="margin-bottom: 14px">
      <form id="admin-create" class="form-grid" @submit.prevent="create">
        <label
          >用户名<input
            :disabled="creating"
            v-model="form.username"
            required
            minlength="3"
            autocomplete="off"
            placeholder="至少 3 个字符"
        /></label>
        <label
          >密码<input
            :disabled="creating"
            v-model="form.password"
            type="password"
            required
            minlength="15"
            autocomplete="new-password"
            placeholder="15 至 128 个字符"
        /></label>
        <label>
          角色
          <select :disabled="creating" v-model="form.role">
            <option value="EDITOR">教研校对（查看、预览和导出）</option>
            <option value="SUPPORT">家长服务（查档与订单）</option>
            <option value="ADMIN">运营管理员</option>
            <option value="SUPER_ADMIN">超级管理员</option>
          </select>
        </label>
        <p class="hint full" role="status">{{ roleScope[form.role] }}</p>
      </form>
      <button class="btn" form="admin-create" type="submit" :disabled="creating || !!listError">创建管理员</button>
    </div>

    <div class="panel">
      <div class="table-wrap" tabindex="0" :aria-busy="reading">
        <table>
          <thead>
            <tr>
              <th>用户名</th>
              <th>角色</th>
              <th>状态</th>
              <th>创建时间</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.id">
              <td>
                {{ row.username }}
                <span v-if="row.id === meId" class="badge info">我</span>
              </td>
              <td>
                <select
                  :aria-label="row.username + ' 的岗位'"
                  :value="row.role"
                  :disabled="!!busyId || row.id === meId"
                  @change="changeRole(row, $event)"
                >
                  <option v-for="(label, role) in roles" :key="role" :value="role">{{ label }}</option>
                </select>
              </td>
              <td>
                <span class="badge" :class="row.enabled ? 'on' : 'off'">
                  {{ row.enabled ? '启用' : '禁用' }}
                </span>
              </td>
              <td>{{ beijingTime(row.createdAt) }}</td>
              <td style="white-space: nowrap">
                <button
                  class="btn ghost sm"
                  type="button"
                  :disabled="!!busyId || row.id === meId"
                  @click="toggle(row)"
                >
                  {{ row.enabled ? '禁用' : '启用' }}
                </button>
                <button class="btn ghost sm" type="button" :disabled="!!busyId" @click="openPasswordDialog(row)">修改密码</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
