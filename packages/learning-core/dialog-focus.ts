// Keep the underlying page and its tab bar outside a modal keyboard loop.
let prior:HTMLElement | null = null
let clean: (()=>void) | undefined

// The follow-up button disappears when the second example opens. Preserve
// keyboard position within this exact card, without moving a pointer user's focus.
export function comparisonFocusAfterRender() {
  if (typeof document === 'undefined') return
  const trigger=document.activeElement
  if (!trigger?.matches('.compare-toggle.continue:focus-visible')) return
  const card=trigger.closest('.compare-card')
  return () => {
    if (!card?.isConnected || document.hidden ||
        (document.activeElement!==document.body && document.activeElement!==trigger)) return
    const title=card.querySelector<HTMLElement>('.question')
    if (!title?.getClientRects().length) return
    title.focus({preventScroll:true})
    title.scrollIntoView({block:'nearest'})
  }
}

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
