import type { Word } from '../contracts/api';

const clipPattern = /^pronunciation\/[a-f0-9]{24}\.mp3$/;
const publicCache = 'wq-public-voice-v1';
const maxClips = 100;
const clipId = (url: URL) => !url.search && !url.hash && !url.username && !url.password &&
  /^https?:$/.test(url.protocol) && /\/pronunciation\/([a-f0-9]{24})\.mp3$/.exec(url.pathname)?.[1];

// Only cache complete content-addressed school recordings. Never persist a
// partial HTTP range, credentials, an arbitrary URL, or a login/error page.
async function verifiedAudio(response: Response | undefined, id: string) {
  if (response?.status !== 200 || response.headers.get('content-type')?.split(';')[0] !== 'audio/mpeg') return;
  const length = Number(response.headers.get('content-length'));
  if (!Number.isSafeInteger(length) || length < 1800 || length > 64000) return;
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== length) return;
  const digest = new Uint8Array(await window.crypto.subtle.digest('SHA-256', bytes));
  const key = Array.from(digest.subarray(0, 12), n => n.toString(16).padStart(2, '0')).join('');
  if (key === id) return new Blob([bytes], { type: 'audio/mpeg' });
}

async function prepareClips(urls: string[], signal: AbortSignal) {
  const cache = await window.caches.open(publicCache);
  let index = 0;
  async function worker() {
    while (!signal.aborted && index < urls.length) {
      const url = urls[index++];
      const id = clipId(new URL(url));
      if (!id) continue;
      try {
        const saved = await cache.match(url);
        if (saved && await verifiedAudio(saved, id)) continue;
        if (saved) await cache.delete(url);
        if (signal.aborted) break;
        const response = await window.fetch(url, {
          signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        });
        const blob = await verifiedAudio(response, id);
        if (!blob || signal.aborted) continue;
        await cache.put(url, new Response(blob, {
          headers: { 'content-type': blob.type, 'content-length': String(blob.size) },
        }));
      } catch (error) {
        if ((error as Error)?.name === 'QuotaExceededError' || window.navigator.onLine === false) break;
      }
    }
  }
  await Promise.all([worker(), worker()]);
  const keys = await cache.keys();
  // Preserve this packet even if it reuses some of the oldest recordings.
  const excess = Math.max(0, keys.length - maxClips);
  const unused = keys.filter(key => !urls.includes(key.url)).slice(0, excess);
  await Promise.all(unused.map(key => cache.delete(key)));
}

export function prepareBrowserAudio(words: readonly Word[], apiBase: string) {
  try {
    const connection = (window.navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (!window.caches || !window.crypto?.subtle || !window.AbortController || !window.fetch ||
        window.navigator.onLine === false || connection?.saveData || connection?.effectiveType?.endsWith('2g')) return;
    const base = new URL(apiBase.replace(/\/+$/, '') + '/', window.location.href);
    // Words first. At most one group and two concurrent public requests.
    const names = [...words.map(w => w.audioUrl), ...words.map(w => w.exampleAudioUrl)];
    const list = names.filter((name): name is string => !!name && clipPattern.test(name));
    const urls = [...new Set(list)].slice(0, 80).map(name => new URL(name, base).href);
    if (!urls.length) return;
    const controller = new AbortController();
    const stop = () => controller.abort();
    const timeout = window.setTimeout(stop, 20000);
    void prepareClips(urls, controller.signal).catch(() => {}).finally(() => window.clearTimeout(timeout));
    return stop;
  } catch { return; } // Private browsing or unsupported storage leaves streaming intact.
}

// Resolve only our content-addressed public clips. Existing absolute links
// and the same-origin recordings in prepared offline lessons stay intact.
export function learningAudio(word: Word, apiBase: string): Word {
  if (!word.audioUrl || !clipPattern.test(word.audioUrl)) return word;
  return { ...word, audioUrl: apiBase.replace(/\/+$/, '') + '/' + word.audioUrl };
}

export const audioStartDeadline = 3800;
let stopCurrent: (() => void) | undefined;

export function stopBrowserAudio() {
  stopCurrent?.();
}

export function playBrowserAudio(word: Word, unavailable?: () => void, ready?: () => void, speed: 1 | 0.8 = 1) {
  stopBrowserAudio();
  let media: HTMLAudioElement | undefined;
  let speech: SpeechSynthesis | undefined;
  let timer: number | undefined;
  let started = false;
  let active = true;
  let usingSpeech = false;
  let localUrl: string | undefined;

  function pauseMedia() {
    const element = media;
    media = undefined;
    if (!element) return;
    element.onended = element.onerror = null;
    element.pause();
    if (localUrl) { URL.revokeObjectURL(localUrl); localUrl = undefined; }
  }

  function cancel() {
    if (!active) return;
    active = false;
    stopCurrent = undefined;
    window.clearTimeout(timer);
    pauseMedia();
    speech?.cancel();
  }

  function fail() {
    if (!active) return;
    cancel();
    unavailable?.();
  }

  function playing() {
    if (!active || started) return;
    started = true;
    window.clearTimeout(timer);
    ready?.();
  }

  function tryLocalVoice() {
    if (!active || usingSpeech) return;
    usingSpeech = true;
    window.clearTimeout(timer);
    pauseMedia();
    try {
      const engine = window.speechSynthesis;
      const voices = engine?.getVoices?.().filter(voice => voice.localService && /^en(?:[-_]|$)/i.test(voice.lang));
      const voice = voices?.find(item => /^en[-_]US$/i.test(item.lang)) ?? voices?.[0];
      if (!voice || !window.SpeechSynthesisUtterance) { fail(); return; }
      // A standalone "read" is normally spoken in the present tense.
      const spoken = word.spelling.toLowerCase() === 'read' && word.phonetic === '/red/' ? 'red' : word.spelling;
      const utterance = new SpeechSynthesisUtterance(spoken);
      utterance.voice = voice;
      utterance.rate = speed;
      utterance.lang = voice.lang.replace('_', '-');
      let voiceStarted = false;
      utterance.onstart = () => {
        if (!active) return;
        // A partial recording may already have signalled readiness. This timer
        // belongs to the replacement voice, even when ready() must not fire twice.
        voiceStarted = true;
        window.clearTimeout(timer);
        playing();
      };
      utterance.onend = () => {
        speech = undefined;
        if (voiceStarted) cancel();
        else fail();
      };
      utterance.onerror = fail;
      speech = engine;
      timer = window.setTimeout(fail, 2000);
      engine.speak(utterance);
    } catch { fail(); }
  }

  function playRecording(src: string, fallback: () => void) {
    const audio = new Audio(src);
    media = audio;
    if (speed !== 1) {
      try {
        audio.preservesPitch = true;
        audio.defaultPlaybackRate = speed;
        audio.playbackRate = speed;
      } catch { /* Older players may only support normal speed. */ }
    }
    const failed = () => { if (active && media === audio) fallback(); };
    audio.onerror = failed;
    audio.onended = () => { if (media === audio) cancel(); };
    timer = window.setTimeout(failed, audioStartDeadline);
    void audio.play().then(() => { if (media === audio) playing(); }, failed);
  }

  // A browser may reject a media range request even when a complete recording
  // has been prepared. Keep lesson assets and verified public clips separate.
  async function retryPreparedAudio() {
    if (!active || started || !word.audioUrl) { tryLocalVoice(); return; }
    try {
      if (!window.caches) { tryLocalVoice(); return; }
      const url = new URL(word.audioUrl, window.location.href);
      const path = /^(.*\/)(?:static\/)?course-packs\/[a-z0-9_./-]+\.mp3$/i.exec(url.pathname);
      const id = clipId(url);
      if (!id && (url.origin !== window.location.origin || !path || url.search || url.hash)) { tryLocalVoice(); return; }
      window.clearTimeout(timer);
      pauseMedia();
      timer = window.setTimeout(tryLocalVoice, 1800);
      let blob: Blob | undefined;
      if (id) {
        const cached = await window.caches.match(url.href, { cacheName: publicCache });
        blob = await verifiedAudio(cached, id);
      } else if (path) {
        const base = path[1].endsWith('/static/') ? path[1].slice(0, -7) : path[1];
        const cached = await window.caches.match(url.href, { cacheName: 'wq-course-assets-v1:' + url.origin + base });
        blob = cached?.status === 200 ? await cached.blob() : undefined;
      }
      if (!active || usingSpeech) return;
      if (!blob?.size || blob.size > 4 * 1024 * 1024 || (blob.type && !/^(audio\/|application\/octet-stream)/i.test(blob.type))) {
        tryLocalVoice(); return;
      }
      window.clearTimeout(timer);
      localUrl = URL.createObjectURL(blob);
      playRecording(localUrl, tryLocalVoice);
    } catch {
      if (!media && localUrl) { URL.revokeObjectURL(localUrl); localUrl = undefined; }
      tryLocalVoice();
    }
  }

  stopCurrent = cancel;
  try {
    // Some browsers enumerate installed voices asynchronously on the first call.
    try { window.speechSynthesis?.getVoices?.(); } catch { /* media still works */ }
    if (word.audioUrl && window.navigator?.onLine === false && clipId(new URL(word.audioUrl, window.location.href))) {
      void retryPreparedAudio();
      return cancel;
    }
    playRecording(word.audioUrl ||
      'https://dict.youdao.com/dictvoice?audio=' + encodeURIComponent(word.spelling) + '&type=2', retryPreparedAudio);
  } catch { void retryPreparedAudio(); }
  return cancel;
}
