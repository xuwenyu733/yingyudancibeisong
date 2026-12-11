const scope = () => new URL(import.meta.env.BASE_URL || '/', window.location.origin).href;
let pending: Promise<ServiceWorkerRegistration> | undefined;

export function startLearningShell() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  pending ??= navigator.serviceWorker.register(new URL('course-worker.js', scope()).href, { updateViaCache: 'none' });
  void pending.catch(() => { pending = undefined; });
}

export async function learningCache() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !('caches' in window)) {
    throw new Error('请在正式网页版（HTTPS 或本机）准备离线课');
  }
  startLearningShell();
  await pending;
  let timer = 0;
  const timeout = new Promise<never>((_, reject) => { timer = window.setTimeout(() => reject(new Error('离线功能准备超时，请刷新后重试')), 12000); });
  const registration = await Promise.race([navigator.serviceWorker.ready, timeout]).finally(() => clearTimeout(timer));
  if (registration.scope !== scope()) throw new Error('离线应用暂未准备好，请刷新后重试');
  return caches.open('wq-course-assets-v1:' + scope());
}
