/** 简单内存限流：按用户名限制登录尝试 */
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 8;
const MAX_TRACKED_NAMES = 10_000;

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();

// Entries are inserted in expiry order. Remove expired names even when
// nobody tries that name again, and avoid an unbounded map of failed logins.
function nextBucket(key: string, now: number) {
  for (const [id, entry] of buckets) {
    if (entry.resetAt > now) break;
    buckets.delete(id);
  }
  if (buckets.size >= MAX_TRACKED_NAMES) throw new Error('登录请求较多，请稍后再试');
  const bucket = { count: 0, resetAt: now + WINDOW_MS };
  buckets.set(key, bucket);
  return bucket;
}

export function assertLoginAllowed(username: string) {
  const key = username.trim().toLowerCase();
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    nextBucket(key, now);
    return;
  }
  if (bucket.count >= MAX_ATTEMPTS) {
    const mins = Math.ceil((bucket.resetAt - now) / 60000);
    throw new Error(`尝试过多，请 ${mins} 分钟后再试`);
  }
}

export function recordLoginFailure(username: string) {
  const key = username.trim().toLowerCase();
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    nextBucket(key, now).count++;
    return;
  }
  bucket.count += 1;
}

export function clearLoginFailures(username: string) {
  buckets.delete(username.trim().toLowerCase());
}
