import type { PracticePacket } from '../contracts/api';
import { learningCache } from './learning-shell';

type MediaSet = { directory: string; files: string[]; receipt: PracticePacket | null };

function acceptedFile(url: string, response: Response | undefined) {
  if (!response || response.status !== 200 || response.headers.get('Content-Length') === '0') return false;
  const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (!type || type === 'application/octet-stream') return true;
  const path = new URL(url).pathname;
  if (path.endsWith('.json')) return type === 'application/json';
  return type.startsWith(path.endsWith('.mp3') ? 'audio/' : 'image/');
}

async function inspect({ directory, files, receipt }: MediaSet) {
  const cache = await learningCache();
  const urls = new Set(files);
  const root = new URL(directory);
  // A retained lesson may use earlier assets. Only media belonging to this
  // course on this origin can be requested on behalf of a saved lesson.
  for (const word of receipt?.words || []) {
    for (const link of [word.audioUrl, word.exampleAudioUrl, word.courseImage?.src]) {
      if (!link) continue;
      try {
        const url = new URL(link, root);
        if (url.origin !== root.origin || url.username || url.password || !url.pathname.startsWith(root.pathname)) continue;
        if (!/\.(mp3|webp|png|jpe?g)$/i.test(url.pathname)) continue;
        url.hash = '';
        urls.add(url.href);
      } catch { /* Ignore invalid links from older drafts. */ }
    }
  }
  const missing = await Promise.all([...urls].map(async url =>
    acceptedFile(url, await cache.match(url)) ? '' : url));
  return { cache, missing: missing.filter(Boolean) };
}

export async function offlineMediaReady(set: MediaSet) {
  try { return !(await inspect(set)).missing.length; }
  catch { return false; }
}

export async function downloadMedia(set: MediaSet) {
  const { cache, missing } = await inspect(set);
  if (!missing.length) return;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15000);
  try {
    await Promise.all(missing.map(async url => {
      const res = await fetch(url, { cache: 'reload', signal: controller.signal, redirect: 'error' });
      if (!acceptedFile(url, res)) throw new Error('invalid media response');
      await cache.put(url, res);
    }));
  } catch (error) {
    controller.abort();
    if (error instanceof Error && error.name === 'QuotaExceededError') {
      throw new Error('设备空间不足，请腾出空间后再准备离线课。');
    }
    throw new Error('课包还没下载完整，联网后请再试一次。');
  } finally {
    window.clearTimeout(timer);
  }
}
