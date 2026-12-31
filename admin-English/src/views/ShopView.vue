<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { deleteShop, fetchShop, upsertShop } from '../api'
import { useSessionStore } from '../stores/session'
import { useEditorChanges } from '../useEditorChanges'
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
      (r.name + ' ' + r.id).toLowerCase().includes(search.value.trim().toLowerCase()),
  ),
)
const selected = computed(() => editing.value ? rows.value.find(r => r.id === form.value.id) : undefined)
const preset = computed(() =>
  selected.value?.boundCategory || (selected.value?.supported ? selected.value.category : ''),
)
const bound = computed(() => preset.value === form.value.category)
const ownerCount = computed(() => selected.value?._count?.inventory ?? 0)
const protectsInventory = computed(() =>
  ownerCount.value > 0 && !!preset.value && !bound.value && selected.value?.category !== form.value.category,
)
const duplicate = computed(() => !editing.value && rows.value.some(r => r.id === form.value.id))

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
const { dirty, mayDiscard } = useEditorChanges(form)
const changed = computed(() => editing.value && !loading.value && !stale.value &&
  !rows.value.some(row => row.id === form.value.id && row.expectedVersion === form.value.expectedVersion))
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
  if (savePending.value || loading.value || stale.value || !mayDiscard()) return
  error.value = ''
  message.value = ''
  editing.value = true
  editorInput.value?.focus()
  form.value = { ...row }
}

const savePending = ref(false)

async function save() {
  if (savePending.value || stale.value || loading.value || changed.value || duplicate.value || protectsInventory.value || mustUnlist.value) return
  if (!session.isSuper) return
  message.value = ''
  error.value = ''
  savePending.value = true
  try {
    const { id, name, category, desc, roomAction, active, expectedVersion } = form.value
    await upsertShop({
      mode: editing.value ? 'edit' : 'create',
      id, name, category, desc, roomAction, active, expectedVersion,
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

async function remove(row: ShopItem) {
  if (!session.isSuper || savePending.value || stale.value || loading.value || row.locked) return
  const { id, expectedVersion } = row
  const note = editing.value && form.value.id === id && dirty() ? '未保存的修改也将丢失。' : ''
  if (!confirm(`确认删除商品「${row.name}」（编号 ${id}）？${note}内置商品或已兑换的商品请改为下架。`)) return
  message.value = ''
  error.value = ''
  try {
    savePending.value = true
    await deleteShop(id, expectedVersion)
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
    <button class="btn line" v-if="stale || (error && session.isSuper)" type="button" :disabled="loading || savePending" @click="load">重新读取列表</button>
    <p v-if="message" class="ok" role="status">{{ message }}</p>
    <p v-if="changed" class="err" role="alert">
      当前商品已被修改或移除。表单内容仍在，请先复制需要保留的修改，再从列表重新选择。
    </p>

    <div v-if="session.isSuper" class="panel" style="margin-bottom: 14px">
      <form :inert="savePending || loading || stale" class="form-grid" id="editor-form" @submit.prevent="save">
        <label>ID<input maxlength="128" v-model.trim="form.id" :disabled="editing" required /></label>
        <label>名称<input ref="editorInput" v-model.trim="form.name" maxlength="120" required /></label>
        <label
          >分类
          <select v-model="form.category" required>
            <option value="furniture">家具方案</option>
            <option value="decor">装饰</option>
            <option value="outfit">伙伴外观</option>
          </select>
        </label>
        <p v-if="ownerCount" class="hint full">
          已有 {{ ownerCount }} 份兑换。{{ selected?.supported ? '下架不影响背包使用，请保留小屋分类。' : '当前没有可用动作，请先核对小屋分类。' }}
        </p>
        <p v-if="preset && !bound" class="hint full">
          这个编号对应「{{ categories[preset] }}」。
          <button type="button" class="btn line sm" @click="form.category = preset">恢复小屋分类</button>
        </p>
        <p v-if="duplicate" class="err full" role="alert">编号已存在，请从下方找到该商品并选择编辑。</p>
        <p v-else-if="protectsInventory" class="err full" role="alert">该分类未绑定原有动作。请先恢复小屋分类，保护已兑换的物品。</p>
        <p v-else-if="mustUnlist" class="err full" role="alert">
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
        <label class="full">描述<input v-model.trim="form.desc" maxlength="500" /></label>
        <p class="hint full" v-if="editing && selected && selected.price !== form.price && Number.isInteger(form.price)">
          价格将从 {{ selected.price }} 积分改为 {{ form.price }} 积分。已有兑换不会被补扣或退回。
        </p>
      </form>
      <button class="btn" type="submit" form="editor-form" :disabled="savePending || loading || stale || changed || duplicate || protectsInventory || mustUnlist">
        保存
      </button>
      <button v-if="editing" type="button" class="btn ghost" :disabled="savePending" @click="mayDiscard() && clear()">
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
        <span role="status">共 {{ filtered.length }} 项</span>
          <button v-if="kind || search || state" type="button" class="btn ghost sm" @click="kind = search = state = ''">清除筛选</button>
      </div>
      <div class="table-wrap" tabindex="0">
        <table>
          <thead>
            <tr>
              <th>名称</th>
              <th>分类</th>
              <th>价格（积分）</th>
              <th>动作</th>
              <th>状态</th>
              <th v-if="session.isSuper"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="!filtered.length && !loading && !stale">
              <td :colspan="session.isSuper ? 6 : 5" class="hint">{{ rows.length ? '没有符合条件的商品，请调整筛选。' : '还没有商品。' }}</td>
            </tr>
            <tr v-for="row in filtered" :key="row.id">
              <td>{{ row.name }}</td>
              <td>{{ categories[row.category] || '未分类' }}</td>
              <td>{{ row.price === 0 ? '免费' : row.price }}</td>
              <td>
                {{
                  row.supported
                    ? ({ outfit: '更换伙伴外观', decor: '切换装饰', furniture: '应用布局' }[row.category] || '应用') + ' · ' + row.name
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
