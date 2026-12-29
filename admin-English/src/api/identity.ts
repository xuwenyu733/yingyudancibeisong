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
    if (current && Date.now() - last > 15 * 60_000) {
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
  window.addEventListener('focus', idle)
  setInterval(idle, 30000)
  window.addEventListener('storage', check)
  window.addEventListener('pageshow', check)
  window.addEventListener('focus', check)
  document.addEventListener('visibilitychange', check)
}

export function saveLogin(token: string, temporary: boolean) {
  assertAdminPage()
  try {
    sessionStorage.removeItem(key)
    localStorage.removeItem(key)
    sessionStorage.removeItem(ended)
    if (temporary) sessionStorage.setItem(key, token)
    else localStorage.setItem(key, token)
    current = token
    // Roles and display names must come from the signed-in session.
    localStorage.removeItem(details)
  } catch {
    throw new Error('浏览器无法保存登录信息，请检查存储空间或隐私设置。')
  }
}

export function endLogin(expected: string) {
  assertAdminPage(expected)
  current = ''
  let failed = false
  try {
    // A quota error while writing the marker must never skip token removal.
    sessionStorage.removeItem(key)
  } catch {
    failed = true
  }
  try {
    sessionStorage.setItem(ended, '1')
  } catch {
    failed = true
  }
  try {
    if (localStorage.getItem(key) === expected) localStorage.removeItem(key)
    localStorage.removeItem(details)
  } catch {
    failed = true
  }
  return !failed
}
