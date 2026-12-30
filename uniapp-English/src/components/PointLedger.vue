<script setup lang="ts">
import {onMounted,onUnmounted} from 'vue'
import {usePointLedger} from '../utils/point-ledger'
const {rows,more,message,loading,balance,opened,inspect,close,check,localDate,refreshOpened}=usePointLedger()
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
    <view v-if="opened" class="ledger-content">
      <view v-if="balance!=null">余额 {{balance}} 分 · 北京时间</view>
      <view v-if="message && !more" role="status">{{message}}<button class="ledger-button" @click="inspect()">重新读取</button></view>
      <view v-if="loading" role="status">正在核对积分…</view>
      <view v-else-if="!message && !rows.length">暂时没有积分变动。</view>
      <view class="ledger-line" v-for="row in rows" :key="row.id">
        <view>{{row.reason}} · {{row.delta>0?'+':''}}{{row.delta}} 分</view>
        <view>{{localDate(row.createdAt)}} · 余额 {{row.balanceAfter}}</view>
      </view>
      <view v-if="message && more" role="status">{{message}}</view>
      <button class="ledger-button" v-if="more" :disabled="loading" @click="inspect(true)">{{ message ? '重试较早记录' : '较早记录' }}</button>
    </view>
  </view>
</template>
<style scoped>
.wallet-detail{margin-top:12px;color:#17493e;text-align:left;font-size:14px}
.ledger-line{padding:9px 0;border-bottom:1px solid #d7e6de;overflow-wrap:anywhere}
.ledger-button{border-radius:14px;background:#f4faf7;color:#164e3f;border:1px solid #c8dfd4;padding:8px 14px;min-height:44px;font-size:14px;margin:6px 0;cursor:pointer;line-height:1.45}
.ledger-content{max-height:280px;overflow:auto;padding:12px;background:white;border-radius:15px}
</style>
