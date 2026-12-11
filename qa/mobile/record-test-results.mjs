import { relative } from 'node:path';

// Node emits a completion event for both an assertion and its containing suite.
// Use unique test IDs to keep the nested assertions and discard their containers.
export default async function* recordTestResults(events) {
  const completed = [];
  const containers = new Set();
  const key = (data, testId) => (data.file || '') + ':' + testId;
  let totals;
  for await (const event of events) {
    if (event.type === 'test:summary' && !event.data.file) totals = event.data.counts;
    if (event.type !== 'test:complete') continue;
    completed.push(event.data);
    if (event.data.parentId) containers.add(key(event.data,event.data.parentId));
  }
  const outcomes = completed.filter(data => !containers.has(key(data,data.testId))
    && !(data.line === 1 && data.name.endsWith('.test.mjs'))).map(data => ({
    file: data.file ? relative(process.cwd(),data.file).replaceAll('\\','/') : '',
    name: data.name,
    line: data.line,
    status: data.skip || data.todo ? 'blocked' : data.details.passed ? 'passed' : 'failed',
    ...(data.skip || data.todo || data.details.error
      ? { reason: String(data.details.error?.message || data.skip || data.todo) } : {}),
  }));
  yield JSON.stringify({ totals, outcomes }, null, 2) + '\n';
}
