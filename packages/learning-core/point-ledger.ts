import { computed,ref } from '@client/utils/reactivity'
import { fetchWallet } from '@client/api'
import { capturePracticeProfile,practiceProfileIsCurrent } from './practice-storage'
import {errorMessage} from '@client/utils/format'
type Ledger=Awaited<ReturnType<typeof fetchWallet>>['ledger']
export function usePointLedger(onRead?:(summary:{childId:string;balance:number})=>void){
  const rows=ref<Ledger>([]),more=ref(''),loading=ref(false),message=ref(''),opened=ref(false),balance=ref<number>()
  const refreshed=ref(false)
  const filters=['全部','收入','支出'] as const
  const filter=ref<typeof filters[number]>('全部')
  const scopeTotals=computed(()=>rows.value.reduce((sum,row)=>{
    if(row.delta>0)sum.earned+=row.delta
    if(row.delta<0)sum.spent-=row.delta
    return sum
  },{earned:0,spent:0}))
  const shown=computed(()=>filter.value==='全部'?rows.value:
    rows.value.filter(row=>filter.value==='收入'?row.delta>0:row.delta<0))
  function pickFilter(key:typeof filters[number]){
    if(!practiceProfileIsCurrent(owner)){close();return}
    filter.value=key
  }
  let marker=0
  let owner=capturePracticeProfile()
  function close(){
    filter.value='全部'
    ++marker;refreshed.value=false;rows.value=[];more.value='';loading.value=false;message.value='';opened.value=false;balance.value=undefined
  }
  function check(){if(!practiceProfileIsCurrent(owner))close()}
  function refreshOpened(){
    if(!opened.value)return
    if(!practiceProfileIsCurrent(owner)){close();return}
    // A receipt invalidates even an in-flight page of older entries.
    close()
    void inspect(false,true)
  }
  async function inspect(append=false,fromBoard=false){
    if(loading.value)return
    if(append){
      if(!more.value||!practiceProfileIsCurrent(owner)){close();return}
    }else{
      close()
      owner=capturePracticeProfile()
    }
    opened.value=true;loading.value=true;refreshed.value=false
    message.value=''
    const seq=++marker
    try{
      let result=await fetchWallet(append?more.value:undefined)
      if(seq!==marker)return
      if(!practiceProfileIsCurrent(owner)||owner.childId!==result.childId){close();return}
      // Do not combine an updated balance with a history that lacks its
      // latest movements. A net-zero change can still have new entries.
      const moved=append && (result.balance!==balance.value ||
        (result.latestLedgerId!=null && result.latestLedgerId!==rows.value[0]?.id))
      if(moved){
        result=await fetchWallet()
        if(seq!==marker)return
        if(!practiceProfileIsCurrent(owner)||owner.childId!==result.childId){close();return}
      }
      const prior=moved?[]:rows.value
      const known=new Set(prior.map(item=>item.id))
      const incoming=result.ledger.filter(x=>{
        if(!x.id || known.has(x.id))return false
        known.add(x.id)
        return true
      })
      if(append && !moved && result.nextLedgerCursor && (result.nextLedgerCursor===more.value || !incoming.length)){
        more.value=''
        message.value='积分明细已变化，请从最新记录重新读取。'
        return
      }
      rows.value=[...prior,...incoming]
      refreshed.value=moved
      balance.value=result.balance
      more.value=result.nextLedgerCursor||''
      if(!rows.value.length)filter.value='全部'
      // A read triggered by the task board must not start a refresh loop.
      if(!fromBoard && Number.isSafeInteger(result.balance) && result.balance>=0)
        onRead?.({childId:result.childId,balance:result.balance})
    }catch(e){
      if(seq!==marker)return
      if(!practiceProfileIsCurrent(owner)){close();return}
      if(append && (e as {status?:number}|undefined)?.status===400)more.value=''
      message.value=errorMessage(e)
    }finally{if(seq===marker)loading.value=false}
  }
  function localDate(raw:string){
    const ms=typeof raw==='string'?Date.parse(raw):NaN
    const t=new Date(ms+8*3600000)
    return ms>0 && Number.isFinite(+t)?t.toISOString().slice(0,16).replace('T',' '):'日期待核对'
  }
  return {rows,shown,filters,filter,pickFilter,scopeTotals,more,loading,message,opened,refreshed,balance,localDate,inspect,close,check,refreshOpened}
}
