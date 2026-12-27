<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { createAdmin, fetchAdmins, updateAdmin } from '../api'
import { useSessionStore } from '../stores/session'
import type { AdminUser } from '../types'

const session = useSessionStore()
const rows = ref<AdminUser[]>([])
const error = ref('')
const message = ref('')
const form = ref({
  username: '',
  password: '',
  role: 'ADMIN' as 'ADMIN' | 'SUPER_ADMIN',
})

const creating = ref(false)
const meId = computed(() => session.user?.id)

async function load() {
  rows.value = await fetchAdmins()
}

onMounted(async () => {
  try {
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败'
  }
})

async function create() {
  if (creating.value || form.value.username.trim().length < 3 || form.value.password.length < 6) return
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
    creating.value = false
  }
}

async function toggle(row: AdminUser) {
  if (row.id === meId.value) {
    error.value = '不能禁用自己的账号'
    return
  }
  message.value = ''
  error.value = ''
  try {
    await updateAdmin(row.id, { enabled: !row.enabled })
    message.value = row.enabled ? '已禁用' : '已启用'
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '操作失败'
  }
}

const passwordDialog = ref<HTMLDialogElement | null>(null)
const selectedAdmin = ref<AdminUser | null>(null)
const newPassword = ref('')
const passwordError = ref('')
const updatingPassword = ref(false)

function openPasswordDialog(row: AdminUser) {
  selectedAdmin.value = row
  passwordError.value = ''
  newPassword.value = ''
  passwordDialog.value?.showModal()
}

async function resetPassword() {
  if (!selectedAdmin.value || updatingPassword.value || newPassword.value.length < 6) return
  updatingPassword.value = true
  passwordError.value = ''
  try {
    await updateAdmin(selectedAdmin.value.id, { password: newPassword.value })
    message.value = '密码已更新'
    passwordDialog.value?.close()
  } catch (e) {
    passwordError.value = e instanceof Error ? e.message : '修改失败，请重试'
  } finally {
    updatingPassword.value = false
  }
}
</script>

<template>
  <div>
    <dialog ref="passwordDialog" class="password-dialog" aria-labelledby="password-heading"
      @close="newPassword = ''" @cancel="updatingPassword && $event.preventDefault()">
      <form @submit.prevent="resetPassword">
        <h2 id="password-heading">修改 {{ selectedAdmin?.username }} 的密码</h2>
        <label>新密码<input type="password" v-model="newPassword" required minlength="6" autocomplete="new-password" autofocus placeholder="至少 6 个字符" /></label>
        <p v-if="passwordError" class="err" role="alert">{{ passwordError }}</p>
        <div class="toolbar">
          <button class="btn ghost" type="button" :disabled="updatingPassword" @click="passwordDialog?.close()">取消</button>
          <button class="btn" type="submit" :disabled="updatingPassword">{{ updatingPassword ? '保存中…' : '保存密码' }}</button>
        </div>
      </form>
    </dialog>
    <div class="page-head">
      <div>
        <h1>管理员账号</h1>
        <p>不可禁用自己；至少保留一名启用的超级管理员</p>
      </div>
    </div>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <p v-if="message" class="ok" role="status">{{ message }}</p>

    <div class="panel" style="margin-bottom: 14px">
      <form id="admin-create" class="form-grid" @submit.prevent="create">
        <label>用户名<input :disabled="creating" v-model="form.username" required minlength="3" autocomplete="off" placeholder="至少 3 个字符" /></label>
        <label>密码<input :disabled="creating" v-model="form.password" type="password" required minlength="6" autocomplete="new-password" placeholder="至少 6 个字符" /></label>
        <label>
          角色
          <select :disabled="creating" v-model="form.role">
            <option value="ADMIN">运营管理员</option>
            <option value="SUPER_ADMIN">超级管理员</option>
          </select>
        </label>
      </form>
      <button class="btn" form="admin-create" type="submit" :disabled="creating">创建管理员</button>
    </div>

    <div class="panel">
      <div class="table-wrap" tabindex="0">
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
              <td>{{ row.role === 'SUPER_ADMIN' ? '超级管理员' : '运营管理员' }}</td>
              <td>
                <span class="badge" :class="row.enabled ? 'on' : 'off'">
                  {{ row.enabled ? '启用' : '禁用' }}
                </span>
              </td>
              <td>{{ row.createdAt }}</td>
              <td style="white-space: nowrap">
                <button
                  class="btn ghost sm"
                  type="button"
                  :disabled="row.id === meId"
                  @click="toggle(row)"
                >
                  {{ row.enabled ? '禁用' : '启用' }}
                </button>
                <button class="btn ghost sm" type="button" @click="openPasswordDialog(row)">
                  修改密码
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
