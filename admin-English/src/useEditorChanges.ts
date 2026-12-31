import { onScopeDispose, watch, type Ref } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { useSessionStore } from './stores/session'

// Only replacing the whole form accepts a new baseline. A background
// list refresh must not turn the operator's half-finished edit into a save.
export function useEditorChanges(form: Ref<object>) {
  const session = useSessionStore()
  let initial = JSON.stringify(form.value)
  watch(form, value => { initial = JSON.stringify(value) }, { flush: 'sync' })
  const dirty = () => JSON.stringify(form.value) !== initial
  const mayDiscard = () => !session.isLoggedIn || !dirty() ||
    confirm('还有未保存的修改。确定放弃这些修改吗？')
  onScopeDispose(session.guardLogout(mayDiscard))
  onBeforeRouteLeave(mayDiscard)
  function protect(event: BeforeUnloadEvent) {
    if (!session.isLoggedIn || !dirty()) return
    event.preventDefault()
    event.returnValue = true
  }
  window.addEventListener('beforeunload', protect)
  onScopeDispose(() => window.removeEventListener('beforeunload', protect))
  return { dirty, mayDiscard }
}
