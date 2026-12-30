<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { deleteShop, fetchShop, upsertShop } from '../api'
import { useSessionStore } from '../stores/session'
import type { ShopItem } from '../types'

const session = useSessionStore()
const rows = ref<ShopItem[]>([])
const error = ref('')
const search = ref(''),
  kind = ref(''),
  state = ref('')
const categories: Record<string, string> = { decor: '装饰', furniture: '家具方案', outfit: '伙伴外观' }
const filtered = computed(() =>
  rows.value.filter(
    (r) =>
      (!state.value || String(r.active) === state.value) &&
      (!kind.value || r.category === kind.value) &&
      (r.name + ' ' + r.id).toLowerCase().includes(search.value.toLowerCase()),
  ),
)
const bound = computed(() =>
  rows.value.some((r) => r.id === form.value.id && r.category === form.value.category && r.supported),
)

const message = ref('')
const empty = (): ShopItem => ({
  id: '',
  name: '',
  category: 'furniture',
  price: 10,
  desc: '',
  roomAction: '{}',
  active: false,
})

const form = ref(empty())
const mustUnlist = computed(() => form.value.active && !bound.value)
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
    rows.value = await fetchShop()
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

function edit(row: ShopItem) {
  if (savePending.value || stale.value) return
  editing.value = true
  editorInput.value?.focus()
  form.value = { ...row }
}

const savePending = ref(false)

async function save() {
  if (savePending.value || stale.value || loading.value || mustUnlist.value) return
  if (!session.isSuper) return
  message.value = ''
  error.value = ''
  savePending.value = true
  try {
    await upsertShop({
      mode: editing.value ? 'edit' : 'create',
      ...form.value,
      price: Number(form.value.price),
    })
    message.value = '商品已保存'
    clear()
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
    savePending.value = true
    await deleteShop(id)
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
        <h1>商城</h1>
        <p>{{ session.isSuper ? '可添加、编辑和删除' : '只读（超管可编辑）' }}</p>
      </div>
    </div>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <button class="btn line" v-if="stale" type="button" :disabled="loading" @click="load">重新读取列表</button>
    <p v-if="message" class="ok" role="status">{{ message }}</p>

    <div v-if="session.isSuper" class="panel" style="margin-bottom: 14px">
      <form :inert="savePending || loading || stale" class="form-grid" id="editor-form" @submit.prevent="save">
        <label>ID<input v-model.trim="form.id" :disabled="editing" required /></label>
        <label>名称<input ref="editorInput" v-model.trim="form.name" required /></label>
        <label
          >分类
          <select v-model="form.category" required>
            <option value="furniture">家具方案</option>
            <option value="decor">装饰</option>
            <option value="outfit">伙伴外观</option>
          </select>
        </label>
        <p v-if="mustUnlist" class="err full" role="alert">
          该分类未绑定当前商品。请将「上架」改为「否」后保存，或恢复原分类。
        </p>
        <p v-else class="hint full">{{ bound ? '已绑定小屋动作' : '未绑定该编号与分类，只能保存为下架草稿。' }}</p>
        <label
          >价格<input v-model.number="form.price" required min="0" max="2147483647" step="1" type="number"
        /></label>
        <p class="hint full">在下方选择已有商品进行编辑。房间动作与商品编号绑定，新编号可先保存为下架草稿。</p>
        <label>
          上架
          <select v-model="form.active">
            <option :disabled="!bound" :value="true">是</option>
            <option :value="false">否</option>
          </select>
        </label>
        <label class="full">描述<input v-model="form.desc" /></label>
      </form>
      <button class="btn" type="submit" form="editor-form" :disabled="savePending || loading || stale || mustUnlist">
        保存
      </button>
      <button v-if="editing" type="button" class="btn ghost" :disabled="savePending" @click="clear">
        退出编辑
      </button>
    </div>

    <div class="panel">
      <div class="toolbar">
        <input v-model="search" aria-label="查找商品" placeholder="商品名称或编号" />
        <select v-model="kind" aria-label="筛选分类">
          <option value="">全部分类</option>
          <option v-for="(v, k) in categories" :key="k" :value="k">{{ v }}</option>
        </select>
        <select v-model="state" aria-label="筛选状态">
          <option value="">所有状态</option>
          <option value="true">已上架</option>
          <option value="false">已下架</option>
        </select>
        <span>共 {{ filtered.length }} 项</span>
      </div>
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
            <tr v-for="row in filtered" :key="row.id">
              <td>{{ row.name }}</td>
              <td>{{ categories[row.category] || '未分类' }}</td>
              <td>{{ row.price }}</td>
              <td>
                {{
                  row.supported
                    ? (row.category === 'outfit' ? '穿戴' : '布置') + ' · ' + row.name
                    : '尚未绑定动作'
                }}
                <details>
                  <summary>编号和配置</summary>
                  {{ row.id }} · {{ row.roomAction }}
                </details>
              </td>
              <td>
                <span class="badge" :class="row.active ? 'on' : 'off'">
                  {{ row.active ? '上架' : '下架' }}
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
                <span v-if="row.locked" class="hint">内置或已兑换，可编辑下架</span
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
