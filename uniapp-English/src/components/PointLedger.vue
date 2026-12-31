<script setup lang="ts">
import {onMounted,onUnmounted} from 'vue'
import {usePointLedger} from '../utils/point-ledger'
const emit=defineEmits<{walletRead:[summary:{childId:string;balance:number}]}>()
const {rows,shown,filters,filter,pickFilter,scopeTotals,more,message,loading,balance,opened,refreshed,inspect,close,check,localDate,refreshOpened}=usePointLedger(summary=>emit('walletRead',summary))
defineExpose({refreshOpened})
import {onHide} from '@dcloudio/uni-app'
onHide(close)
// #ifdef H5
onMounted(()=>{window.addEventListener('storage',check);window.addEventListener('focus',check)})
onUnmounted(()=>{window.removeEventListener('storage',check);window.removeEventListener('focus',check);close()})
// #endif
</script>
<template>
  <view class="wallet-detail">
    <button class="ledger-button" :aria-expanded="opened" @click="opened ? close() : inspect()">{{opened?'收起明细':'商城积分明细'}}</button>
    <view v-if="opened" :key="rows[0]?.id || 'empty-ledger'" class="ledger-content" role="region" aria-label="积分变动记录" tabindex="0">
      <view class="ledger-heading" v-if="balance!=null">余额 {{balance}} 分 · 北京时间</view>
      <view v-if="refreshed" role="status">积分有变动，已更新到最新记录。</view>
      <view v-if="message && !more" role="status">{{message}}<button class="ledger-button" @click="inspect()">重新读取</button></view>
      <view v-if="loading" role="status">正在核对积分…</view>
      <view v-else-if="!message && !rows.length">暂时没有积分变动。</view>
      <view v-if="rows.length" class="ledger-flows" role="status">
        已加载 {{rows.length}} 笔 · 收入 {{scopeTotals.earned}} 分 · 支出 {{scopeTotals.spent}} 分
      </view>
      <view v-if="rows.length > 1 || more || filter!=='全部'" class="ledger-filters" role="group" aria-label="筛选已加载的记录">
        <button v-for="option in filters" :key="option" class="ledger-filter" :class="{ selected:filter===option }"
          :aria-pressed="filter===option" @click="pickFilter(option)">{{ option }}</button>
      </view>
      <view v-if="rows.length && !shown.length" class="ledger-empty" role="status">已加载的记录中暂无{{filter}}。{{more ? '可以加载较早记录。' : ''}}</view>
      <view class="ledger-line" v-for="row in shown" :key="row.id">
        <view class="movement" :class="{expense:row.delta<0}">{{row.reason}} · {{row.delta>0?'+':''}}{{row.delta}} 分</view>
        <view class="when">{{localDate(row.createdAt)}} · 余额 {{row.balanceAfter}}</view>
      </view>
      <view v-if="message && more" role="status">{{message}}</view>
      <button class="ledger-button" v-if="more" :disabled="loading" @click="inspect(true)">{{ message ? '重试较早记录' : '较早记录' }}</button>
    </view>
  </view>
</template>
<style scoped src="../../../packages/design-system/point-ledger.css"></style>
