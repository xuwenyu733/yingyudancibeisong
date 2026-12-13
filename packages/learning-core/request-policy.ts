// Study packets carry no points. Session and room evidence receipts can be
// retried with their original IDs. Other writes need their own recovery policy.
const boundedStudyRequests = new Set(['/study/practice', '/study/sessions', '/study/context-evidence']);

export function requestDeadline(path: string, method: 'GET' | 'POST' = 'GET') {
  return method === 'GET' || boundedStudyRequests.has(path) || path.endsWith('/daily-goal') ? 12_000 : undefined;
}
