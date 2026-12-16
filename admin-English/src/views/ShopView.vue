<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { deleteShop, fetchShop, upsertShop } from '../api'
import { useSessionStore } from '../stores/session'
import type { ShopItem } from '../types'

const session = useSessionStore()
const rows = ref<ShopItem[]>([])
const error = ref('')
const message = ref('')
const form = ref<ShopItem>({
  id: '',
  name: '',
  category: 'furniture',
  price: 10,
  desc: '',
  roomAction: '{}',
  active: false,
})

async function load() {
  rows.value = await fetchShop()
}

onMounted(async () => {
  try {
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败'
  }
})

const editorInput = ref<HTMLInputElement | null>(null)

function edit(row: ShopItem) {
  editorInput.value?.focus()
  form.value = { ...row }
}

const savePending = ref(false)

async function save() {
  if (savePending.value) return
  if (!session.isSuper) return
  message.value = ''
  error.value = ''
  savePending.value = true
  try {
    await upsertShop({ ...form.value, price: Number(form.value.price) })
    message.value = '商品已保存'
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败'
  } finally {
    savePending.value = false
  }
}

async function remove(id: string) {
  if (!session.isSuper || !confirm('确认删除未兑换的商品？内置商品或已兑换的商品请改为下架。')) return
  error.value = ''
  try {
    await deleteShop(id)
    message.value = '已删除'
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '删除失败，请重试'
  }
}
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1>商城</h1>
        <p>{{ session.isSuper ? '可添加、编辑和删除' : '只读（超管可编辑）' }}</p>
      </div>
    </div>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <p v-if="message" class="ok" role="status">{{ message }}</p>

    <div v-if="session.isSuper" class="panel" style="margin-bottom: 14px">
      <form class="form-grid" id="editor-form" @submit.prevent="save">
        <label>ID<input v-model.trim="form.id" required /></label>
        <label>名称<input ref="editorInput" v-model.trim="form.name" required /></label>
        <label>分类
          <select v-model="form.category" required>
            <option value="furniture">家具方案</option>
            <option value="decor">装饰</option>
            <option value="outfit">伙伴外观</option>
          </select>
        </label>
        <label>价格<input v-model.number="form.price" required min="0" max="2147483647" step="1" type="number" /></label>
        <p class="hint full">在下方选择已有商品进行编辑。房间动作与商品编号绑定，新编号可先保存为下架草稿。</p>
        <label>
          上架
          <select v-model="form.active">
            <option :value="true">是</option>
            <option :value="false">否</option>
          </select>
        </label>
        <label class="full">描述<input v-model="form.desc" /></label>
      </form>
      <button class="btn" type="submit" form="editor-form" :disabled="savePending">保存</button>
    </div>

    <div class="panel">
      <div class="table-wrap" tabindex="0">
        <table>
          <thead>
            <tr>
              <th>名称</th>
              <th>分类</th>
              <th>价格</th>
              <th>动作</th>
              <th>状态</th>
              <th v-if="session.isSuper"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.id">
              <td>{{ row.name }}</td>
              <td>{{ row.category }}</td>
              <td>{{ row.price }}</td>
              <td>{{ row.roomAction }}</td>
              <td>
                <span class="badge" :class="row.active ? 'on' : 'off'">
                  {{ row.active ? '上架' : '下架' }}
                </span>
              </td>
              <td v-if="session.isSuper" style="white-space: nowrap">
                <button class="btn ghost sm" type="button" @click="edit(row)">编辑</button>
                <button class="btn danger sm" type="button" @click="remove(row.id)">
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
