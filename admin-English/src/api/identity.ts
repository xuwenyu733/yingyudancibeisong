// Hold the identity that produced this page. Never attach a newer tab's
// credentials to actions taken on an older operator's data.
const key = 'wq_admin_token'
const details = 'wq_admin_user'
export function storedToken() {
  try { return localStorage.getItem(key) || '' } catch { return '' }
}

let current = storedToken()
let redirecting = false
export function assertAdminPage(expected = current) {
  if (storedToken() !== current && !redirecting) {
    redirecting = true
    window.location.replace('/login')
  }
  if (redirecting || expected !== current) throw new Error('登录账号已变化，请重新打开页面。')
  return current
}

export function watchAdminPage() {
  const check = () => {
    try { assertAdminPage() } catch { /* a new login page is already loading */ }
  }
  window.addEventListener('storage', check)
  window.addEventListener('pageshow', check)
  window.addEventListener('focus', check)
  document.addEventListener('visibilitychange', check)
}

export function saveLogin(token: string) {
  assertAdminPage()
  try {
    localStorage.setItem(key, token)
    current = token
    // Roles and display names must come from the signed-in session.
    localStorage.removeItem(details)
  } catch { throw new Error('浏览器无法保存登录信息，请检查存储空间或隐私设置。') }
}

export function endLogin(expected: string) {
  assertAdminPage(expected)
  current = ''
  localStorage.removeItem(key)
  localStorage.removeItem(details)
}
