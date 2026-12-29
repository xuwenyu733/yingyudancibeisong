<script setup lang="ts">
import {nextTick,onMounted,onUnmounted,ref} from 'vue'
import type {ShopGoods} from '../types/api'
import {shopCatalog,applyShopItem} from '../api'
import {capturePracticeProfile,practiceProfileIsCurrent} from '../utils/practice-storage'
import {errorMessage} from '../utils/format'
import PointLedger from './PointLedger.vue'

const section=ref<'shop'|'bag'|''>('')
const balance=ref<number>()
const rows=ref<ShopGoods[]>([])
const pending=ref(''),notice=ref(''),loading=ref(false),offer=ref('')
let owner=capturePracticeProfile(),sequence=0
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
  const n=++sequence
  try{
    const result=await shopCatalog(target==='bag')
    if(n!==sequence||!check())return
    rows.value=result.items
    balance.value=result.balance
    notice.value=after
    if(select){
      await nextTick()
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
  document.getElementById('catalog-item-'+id)?.querySelector('button')?.focus()
}
async function choose(item:ShopGoods,confirm=false){
  if(pending.value||!check())return
  if(section.value==='shop'&&item.owned){await open('bag',item.id);return}
  if(section.value==='shop'&&!confirm){offer.value=item.id;return}
  if(confirm&&offer.value!==item.id)return
  const isBag=section.value==='bag',n=sequence
  offer.value='';pending.value=item.name
  try{
    await applyShopItem(item,isBag)
    if(n!==sequence||!check())return
    pending.value=''
    await open('bag',item.id,isBag?'已设置，下次进屋时生效。':'已兑换，已放入背包。')
  }catch(e){if(n===sequence && check())notice.value=errorMessage(e)+' 请先重新查看背包确认状态。'}
  finally{if(n===sequence)pending.value=''}
}
</script>
<template>
  <section class="card catalog">
    <div class="tools">
      <button class="btn line" :aria-expanded="section==='shop'" :disabled="!!pending" @click="open('shop')">积分商城</button>
      <button class="btn line" :aria-expanded="section==='bag'" :disabled="!!pending" @click="open('bag')">我的背包</button>
      <button class="pill" v-if="section" :disabled="!!pending" @click="close">收起</button>
    </div>
    <PointLedger/>
    <div role="status" class="message">{{ pending?'正在处理「'+pending+'」…':loading?'正在核对…':notice }}</div>
    <template v-if="section && balance!=null">
      <p>商城积分 {{ balance }} 分 · 小屋积分另计。家具是摆放方案，需要对应楼层已有家具、未锁定并有足够空间。兑换后在背包应用，下次进入小屋生效。</p>
      <div class="items">
        <article v-for="item in rows" :key="item.id" :id="'catalog-item-'+item.id" tabindex="-1">
          <h3>{{item.name}}</h3><p class="muted">{{item.desc}}</p>
          <div v-if="offer===item.id" class="tools" @keydown.esc="cancel(item.id)">
            <span>确认后剩 {{balance-item.price}} 分</span>
            <button class="pill" @click="cancel(item.id)">再想想</button>
            <button class="btn" @click="choose(item,true)">确认兑换</button>
          </div>
          <router-link v-else-if="section==='shop'&&!item.owned&&item.price>balance" class="pill" to="/partner/tasks">{{label(item)}}，去做任务</router-link>
          <button v-else class="btn line" :disabled="!!pending || (section==='bag' && item.category==='outfit' && item.equipped)" @click="choose(item)">{{label(item)}}</button>
        </article>
      </div>
      <p v-if="!rows.length">{{section==='bag'?'还没有物品，可去积分商城看看。':'暂时没有可兑换的物品。'}}</p>
    </template>
  </section>
</template>
<style scoped>
.catalog{margin-top:16px}.items{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,235px),1fr))}
.items article{padding:18px 16px;border:1px solid #dce8df;border-radius:17px;background:#fcfdf8;overflow-wrap:anywhere}
.items article:focus{outline:3px solid #19805a;outline-offset:1px}
.tools{display:flex;flex-wrap:wrap;align-items:center;gap:10px}.message:not(:empty){margin:12px 0;padding:10px;background:#fff5e2;color:#603c0f;border-radius:14px}
h3{margin:0}.tools [aria-expanded="true"]{background:#14634e;color:white}
</style>
