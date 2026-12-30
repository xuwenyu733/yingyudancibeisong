import { ref } from '@client/utils/reactivity'
import { fetchWallet } from '@client/api'
import { capturePracticeProfile,practiceProfileIsCurrent } from './practice-storage'
import {errorMessage} from '@client/utils/format'
type Ledger=Awaited<ReturnType<typeof fetchWallet>>['ledger']
export function usePointLedger(){
  const rows=ref<Ledger>([]),more=ref(''),loading=ref(false),message=ref(''),opened=ref(false),balance=ref<number>()
  let marker=0
  let owner=capturePracticeProfile()
  function close(){
    ++marker;rows.value=[];more.value='';loading.value=false;message.value='';opened.value=false;balance.value=undefined
  }
  function check(){if(!practiceProfileIsCurrent(owner))close()}
  function refreshOpened(){
    if(!opened.value)return
    if(!practiceProfileIsCurrent(owner)){close();return}
    // A receipt invalidates even an in-flight page of older entries.
    close()
    void inspect()
  }
  async function inspect(append=false){
    if(loading.value)return
    if(append){
      if(!more.value||!practiceProfileIsCurrent(owner)){close();return}
    }else{
      close()
      owner=capturePracticeProfile()
    }
    opened.value=true;loading.value=true
    message.value=''
    const seq=++marker
    try{
      const result=await fetchWallet(append?more.value:undefined)
      if(seq!==marker)return
      if(!practiceProfileIsCurrent(owner)||owner.childId!==result.childId){close();return}
      const known=new Set(rows.value.map(item=>item.id))
      const incoming=result.ledger.filter(x=>{
        if(!x.id || known.has(x.id))return false
        known.add(x.id)
        return true
      })
      if(append && result.nextLedgerCursor && (result.nextLedgerCursor===more.value || !incoming.length)){
        more.value=''
        message.value='积分明细已变化，请从最新记录重新读取。'
        return
      }
      rows.value=[...rows.value,...incoming]
      balance.value=result.balance
      more.value=result.nextLedgerCursor||''
    }catch(e){
      if(seq!==marker)return
      if(!practiceProfileIsCurrent(owner)){close();return}
      if(append && (e as {status?:number}|undefined)?.status===400)more.value=''
      message.value=errorMessage(e)
    }finally{if(seq===marker)loading.value=false}
  }
  function localDate(raw:string){
    const t=new Date(raw)
    return Number.isFinite(t.getTime())?new Date(t.getTime()+8*3600000).toISOString().slice(0,16).replace('T',' '):'日期待核对'
  }
  return {rows,more,loading,message,opened,balance,localDate,inspect,close,check,refreshOpened}
}
