// Hold the identity that produced this page. Never attach a newer tab's
// credentials to actions taken on an older operator's data.
const key = 'wq_admin_token'
const details = 'wq_admin_user'
const ended = 'wq-admin-ended'
export function storedToken() {
  try {
    if (sessionStorage.getItem(ended)) return ''
    return sessionStorage.getItem(key) || localStorage.getItem(key) || ''
  } catch {
    return ''
  }
}

let current = storedToken()
let redirecting = false
export function assertAdminPage(expected = current) {
  if (storedToken() !== current && !redirecting) {
    redirecting = true
    document.documentElement.style.visibility = 'hidden'
    window.location.replace('/login')
  }
  if (redirecting || expected !== current) throw new Error('登录账号已变化，请重新打开页面。')
  return current
}

export function watchAdminPage() {
  const check = () => {
    try {
      assertAdminPage()
    } catch {
      /* a new login page is already loading */
    }
  }
  let last = Date.now()
  function idle() {
    if(!redirecting && current && Date.now() - last >= 15 * 60_000) {
      document.documentElement.style.visibility = 'hidden'
      try {
        endLogin(current)
      } finally {
        window.location.replace('/login?expired=1')
      }
    }
  }
  function active() {
    idle()
    last = Date.now()
  }
  window.addEventListener('pointerdown', active, true)
  window.addEventListener('keydown', active, true)
  // A frozen page may not have received any timer callbacks. Check ownership
  // and idle time before a restored tab can continue work.
  const resume = () => {
    check()
    if (!document.hidden) idle()
  }
  window.addEventListener('wheel', active, { capture: true, passive: true })
  setInterval(idle, 30000)
  window.addEventListener('storage', check)
  window.addEventListener('pageshow', resume)
  window.addEventListener('focus', resume)
  document.addEventListener('visibilitychange', resume)
}

// On shared machines a storage operation can return without taking effect.
// Verify the result and limit cleanup to the operator who initiated it.
function removeValue(storage: Storage, name: string, expected?: string) {
  const value = storage.getItem(name)
  if (!value || (expected !== undefined && value !== expected)) return true
  try { storage.removeItem(name) } catch { /* A blank value may still work. */ }
  if (storage.getItem(name) === value) storage.setItem(name, '')
  return !storage.getItem(name)
}

export function saveLogin(token: string, temporary: boolean) {
  assertAdminPage()
  if (!token?.trim()) throw new Error('未能确认登录，请重新登录。')
  let target: Storage | undefined
  try {
    target = temporary ? sessionStorage : localStorage
    if (!removeValue(sessionStorage, key) || !removeValue(sessionStorage, ended)) throw new Error()
    if (!temporary && !removeValue(localStorage, details)) throw new Error()
    target.setItem(key, token)
    if (target.getItem(key) !== token || storedToken() !== token) throw new Error()
    current = token
  } catch {
    try { if (target) removeValue(target, key, token) } catch { /* Remain signed out. */ }
    try { sessionStorage.setItem(ended, '1') } catch { /* No usable session. */ }
    throw new Error('浏览器无法保存登录信息，请检查存储空间或隐私设置。')
  }
}

export function endLogin(expected: string) {
  assertAdminPage(expected)
  current = ''
  let cleared = true
  try {
    if (!removeValue(sessionStorage, key, expected)) cleared = false
  } catch { cleared = false }
  try {
    sessionStorage.setItem(ended, '1')
    if (sessionStorage.getItem(ended) !== '1') cleared = false
  } catch { cleared = false }
  try {
    if (!removeValue(localStorage, key, expected)) cleared = false
  } catch { cleared = false }
  try {
    if (!removeValue(localStorage, details)) cleared = false
  } catch { cleared = false }
  return cleared
}
