import type { PracticePacket } from '../contracts/api';
import clips from '../offline-audio/clips.json';
import images from './course-images.json';
import { learningCache } from './learning-shell';

type MediaSet = { directory: string; files: string[]; receipt: PracticePacket | null };
// Audio uses the existing 12-byte recording ID. Images have full SHA-256
// digests. Older packets may also reference files outside the current index.
const mediaIds = new Map([...Object.entries(clips), ...Object.entries(images)]);

async function acceptedFile(url: string, response: Response | undefined) {
  if (!response || response.status !== 200 || response.headers.get('Content-Length') === '0') return false;
  const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  const path = new URL(url).pathname;
  const name = path.split('/course-packs/').at(-1) ?? '';
  const id = mediaIds.get(name);
  // A 200 response can still be a truncated image or recording. Check the exact
  // content before offering entry or reusing an old packet after repair.
  if (id) {
    try {
      const bytes = await response.clone().arrayBuffer();
      const hash = new Uint8Array(await window.crypto.subtle.digest('SHA-256', bytes));
      if (Array.from(hash.subarray(0, id.length / 2), b => b.toString(16).padStart(2, '0')).join('') !== id) return false;
    } catch { return false; }
  }
  if (!type || type === 'application/octet-stream') return true;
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
    await acceptedFile(url, await cache.match(url)) ? '' : url));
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
      if (!await acceptedFile(url, res)) throw new Error('invalid media response');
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
