<script setup lang="ts">
import {nextTick,onMounted,onUnmounted,ref} from 'vue'
import type {ShopGoods} from '../types/api'
import {shopCatalog,applyShopItem} from '../api'
import {ApiResponseError} from '../api/http'
import {offerDetail,shopArt,shopDescription} from '../utils/shop-art'
import {capturePracticeProfile,practiceProfileIsCurrent} from '../utils/practice-storage'
import {errorMessage} from '../utils/format'
import PointLedger from './PointLedger.vue'

const emit=defineEmits<{purchase:[];walletRead:[summary:{childId:string;balance:number}]}>()
const ledger=ref<InstanceType<typeof PointLedger>>()
const shopToggle=ref<HTMLButtonElement>()
const section=ref<'shop'|'bag'|''>('')
const balance=ref<number>()
const rows=ref<ShopGoods[]>([])
const pending=ref(''),notice=ref(''),loading=ref(false),offer=ref('')
let owner=capturePracticeProfile(),sequence=0,balanceRevision=0
function receiveLedger(summary:{childId:string;balance:number}){
  if(section.value && !pending.value && check() && owner.childId===summary.childId && balance.value!==summary.balance)
    applyBalance(summary.balance)
  emit('walletRead',summary)
}
function onBalanceChange(amount:number){
  ledger.value?.refreshOpened()
  applyBalance(amount)
}
function applyBalance(amount:number){
  if(section.value && check() && !pending.value){
    balanceRevision++
    balance.value=amount
    if(offer.value)notice.value='积分已更新，请核对兑换后的余额。'
  }
}
defineExpose({onBalanceChange})
function close(){
  sequence++;section.value=offer.value=pending.value=notice.value=''
  balance.value=undefined;rows.value=[];loading.value=false
}
function check(){
  if(practiceProfileIsCurrent(owner))return true
  close()
  notice.value='档案已切换，请重新查看商城。'
  return false
}
onMounted(()=>{window.addEventListener('storage',check);window.addEventListener('focus',check)})
onUnmounted(()=>{window.removeEventListener('storage',check);window.removeEventListener('focus',check);close()})
async function open(target:'shop'|'bag',select='',after=''){
  if(pending.value)return
  close()
  owner=capturePracticeProfile()
  if(!owner.childId){notice.value='请先选择一个孩子的档案。';return}
  section.value=target;loading.value=true
  const n=++sequence, startingBalanceRevision=balanceRevision
  try{
    const result=await shopCatalog(target==='bag')
    if(n!==sequence||!check())return
    rows.value=result.items
    if(startingBalanceRevision===balanceRevision)balance.value=result.balance
    loading.value=false
    notice.value=after
    if(select){
      await nextTick()
      if(n!==sequence||!check())return
      const item=document.getElementById('catalog-item-'+select)
      if(item)item.focus()
      else notice.value='暂时没在背包里找到这件物品，请重新读取。'
    }
  }catch(e){if(n===sequence && check())notice.value=after?after+' 列表暂时没有刷新，请勿重复操作。':errorMessage(e)}
  finally{if(n===sequence)loading.value=false}
}
function label(item:ShopGoods){
  if(section.value==='shop')return item.owned?'在背包中查看':item.price>(balance.value||0)?'还差 '+(item.price-(balance.value||0))+' 分':'兑换 · '+item.price+' 分'
  if(item.category==='outfit')return item.equipped?'穿戴中':'穿戴'
  return item.id==='lamp-night'&&item.equipped?'关闭暖光':'应用到小屋'
}
async function cancel(id:string){
  offer.value=''
  await nextTick()
  document.getElementById('catalog-item-'+id)?.querySelector<HTMLElement>('button,a')?.focus()
}
async function choose(item:ShopGoods,confirm=false){
  if(pending.value||!check())return
  if(section.value==='shop'&&item.owned){await open('bag',item.id);return}
  if(section.value==='shop'&&!confirm){
    offer.value=item.id
    await nextTick()
    if(offer.value===item.id && check())
      document.getElementById('catalog-item-'+item.id)?.querySelector<HTMLButtonElement>('.cancel-offer')?.focus()
    return
  }
  if(confirm&&offer.value!==item.id)return
  if(confirm && (balance.value==null || balance.value<item.price)){await cancel(item.id);return}
  const isBag=section.value==='bag',n=sequence
  offer.value='';pending.value=item.name
  try{
    await applyShopItem(item,isBag)
    if(n!==sequence||!check())return
    pending.value=''
    if(!isBag){
      ledger.value?.refreshOpened()
      emit('purchase')
    }
    await open('bag',item.id,isBag?'已设置，下次进屋时生效。':'已兑换，已放入背包。')
  }catch(e){
    if(n!==sequence||!check())return
    if(!isBag && e instanceof ApiResponseError && [404,409].includes(e.status)){
      pending.value=''
      await open('shop','',errorMessage(e))
      return
    }
    if(!isBag && (!(e instanceof ApiResponseError) || !e.status || e.status===408 || e.status>=500)){
      // A lost reply is not a reason to issue a second debit. Check this
      // child's real inventory once; ownership alone does not prove a new debit.
      const bag=await shopCatalog(true).catch(()=>null)
      if(n!==sequence||!check())return
      if(bag?.items.some(row=>row.id===item.id)){
        rows.value=bag.items
        balance.value=bag.balance
        section.value='bag'
        notice.value='已核对，「'+item.name+'」已在背包，不必再次兑换。'
        ledger.value?.refreshOpened()
        emit('purchase')
        await nextTick()
        if(n===sequence && check())document.getElementById('catalog-item-'+item.id)?.focus()
      }else notice.value='未确认兑换，请先查看背包和积分明细。'
      return
    }
    notice.value=errorMessage(e)+' 请先重新查看背包确认状态。'
  }
  finally{if(n===sequence)pending.value=''}
}
</script>
<template>
  <section class="card catalog">
    <div class="tools">
      <button ref="shopToggle" class="btn line" :aria-expanded="section==='shop'" :disabled="!!pending" @click="open('shop')">积分商城</button>
      <button class="btn line" :aria-expanded="section==='bag'" :disabled="!!pending" @click="open('bag')">我的背包</button>
      <button class="pill" v-if="section" :disabled="!!pending" @click="close();shopToggle?.focus()">收起</button>
    </div>
    <PointLedger ref="ledger" @wallet-read="receiveLedger"/>
    <div role="status" class="message">{{ pending?'正在处理「'+pending+'」…':loading?'正在核对…':notice }}</div>
    <template v-if="section && !loading && balance!=null">
      <p class="balance-note"><strong>商城积分 {{ balance }} 分</strong> · 小屋积分另计。家具是摆放方案，兑换后在背包应用，下次进入小屋生效。</p>
      <div class="items">
        <article v-for="item in rows" :key="item.id" :id="'catalog-item-'+item.id" :aria-label="item.name" tabindex="-1">
          <div class="product-head">
            <img :src="shopArt(item.id,'/illustrations/')" width="64" height="64" alt="" />
            <div><h3>{{item.name}}</h3><span class="kind">{{item.category==='furniture'?'摆放方案':item.category==='decor'?'房间装饰':'伙伴外观'}}</span></div>
          </div>
          <p class="muted">{{shopDescription(item.id,item.desc)}}</p>
          <p v-if="section==='bag' && item.usable===false" class="muted">这件旧物品仍在背包，当前版本暂不能使用。</p>
          <div v-else-if="offer===item.id" class="tools offer" role="group" :aria-label="'兑换'+item.name" @keydown.esc="cancel(item.id)">
            <strong>{{item.price>balance ? '积分已更新，还差 '+(item.price-balance)+' 分。' : item.price ? '花 '+item.price+' 分，还剩 '+(balance-item.price)+' 分' : '免费兑换，不扣积分'}}</strong>
            <span>{{offerDetail(item)}}</span>
            <button class="pill cancel-offer" @click="cancel(item.id)">再想想</button>
            <button class="btn" :disabled="item.price>balance" @click="choose(item,true)">确认兑换</button>
          </div>
          <router-link v-else-if="section==='shop'&&!item.owned&&item.price>balance" class="pill" to="/partner/tasks">{{label(item)}}，去做任务</router-link>
          <button v-else class="btn line" :aria-label="label(item)+' · '+item.name" :disabled="!!pending || (section==='bag' && item.category==='outfit' && item.equipped)" @click="choose(item)">{{label(item)}}</button>
        </article>
      </div>
      <p v-if="!rows.length">{{section==='bag'?'还没有物品，可去积分商城看看。':'暂时没有可兑换的物品。'}}</p>
    </template>
  </section>
</template>
<style scoped>
.catalog{margin-top:16px}.items{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(min(100%,max(255px,calc((100% - 24px)/3))),1fr))}
.items article{padding:18px 16px;border:1px solid #dce8df;border-radius:17px;background:linear-gradient(155deg,#fffefa,#f5fbf7);overflow-wrap:anywhere;display:flex;flex-direction:column;gap:12px;min-width:0;align-items:stretch}
.product-head{display:flex;align-items:center;gap:12px}.product-head img{max-width:27%;height:auto;flex-shrink:0}.product-head h3{font-size:18px;line-height:1.4}
.balance-note{line-height:1.65;color:#3c584e}.balance-note strong,.kind{color:#14634e}.kind{font-size:13px}
.items .muted{line-height:1.65;margin:0 0 auto}
.tools.offer{padding:12px 10px;background:#fff4d9;border-radius:14px;line-height:1.6;font-size:14px;color:#643d10}.offer strong,.offer span{flex-basis:100%}
.offer button{flex:1 1 auto;min-height:44px;padding:9px}
.items article:focus{outline:3px solid #19805a;outline-offset:1px}
.tools{display:flex;flex-wrap:wrap;align-items:center;gap:10px}.message:not(:empty){margin:12px 0;padding:10px;background:#fff5e2;color:#603c0f;border-radius:14px}
h3{margin:0}.tools [aria-expanded="true"]{background:#14634e;color:white}
</style>
