// Keep the underlying page and its tab bar outside a modal keyboard loop.
let prior:HTMLElement | null = null
let clean: (()=>void) | undefined
export function syncGoalDialog(open:boolean,cancel:()=>void) {
  if(typeof document==='undefined')return
  clean?.();clean=undefined
  if(!open){
    const restore=prior
    prior=null
    if(restore?.isConnected && !document.querySelector('.privacy-body'))restore.focus({preventScroll:true})
    return
  }
  const box = document.querySelector<HTMLElement>('.goal-confirm')
  if(!box)return
  prior??=document.activeElement as HTMLElement|null
  const controls=()=>Array.from(box.querySelectorAll<HTMLElement>('button,uni-button,[tabindex="0"]'))
    .filter(b=>b.getClientRects().length&&!b.matches('[disabled],[aria-disabled="true"]'))
  const focus=()=>controls().at(-1)?.focus()
  const key=(event:KeyboardEvent)=>{
    if(!box.isConnected||document.querySelector('.privacy-body'))return
    if (event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();cancel();return}
    if (event.key!=='Tab')return
    const all=controls(),index=all.indexOf(document.activeElement as HTMLElement)
    if(index===-1 || index===(event.shiftKey?0:all.length-1)){
      event.preventDefault();event.stopImmediatePropagation()
      all[event.shiftKey?all.length-1:0]?.focus()
    }
  }
  document.addEventListener('keydown',key,true)
  clean=()=>document.removeEventListener('keydown',key,true)
  focus()
}
