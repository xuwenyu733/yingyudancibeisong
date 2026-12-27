// Study packets carry no points. Session and room evidence receipts can be
// retried with their original IDs. Other writes need their own recovery policy.
const boundedStudyRequests = new Set(['/study/practice', '/study/sessions', '/study/context-evidence']);

/** Keep transport errors separate from the original response used for recovery. */
export function responseMessage(status: number, body: unknown): string {
  const first = Array.isArray(body) ? body[0] : body;
  const message = typeof first === 'string' ? first.trim() : '';
  if (status >= 500 && status < 600) {
    // The API also uses 503 for short, actionable sign-in and audio notices.
    if (status === 503 && /^[\u3400-\u9fff，。、“”！？：\s]{1,80}$/.test(message) && !/[\r\n]/.test(message)) return message;
    return '学习服务暂时不可用，请稍后再试。';
  }
  return message || '请求失败';
}

export function requestDeadline(path: string, method: 'GET' | 'POST' = 'GET') {
  if (path === '/auth/guardian/erase') return 90000;
  if (path === '/study/continuity' || path.startsWith('/study/continuity/')) return 5_000;
  if (path.startsWith('/auth/') || (method === 'POST' && path === '/children') ||
      path === '/children/offline-import' || path.endsWith('/textbook') || path.startsWith('/reminders/') ||
      path.startsWith('/economy/')) return 15_000;
  return method === 'GET' || boundedStudyRequests.has(path) || path.endsWith('/daily-goal') ? 12_000 : undefined;
}
