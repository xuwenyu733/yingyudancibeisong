export function discardUnscopedWrongDetails() {
  try { uni.removeStorageSync('wq_last_session_wrongs'); }
  catch { /* Old wrong-answer details are never read by the current app. */ }
}
