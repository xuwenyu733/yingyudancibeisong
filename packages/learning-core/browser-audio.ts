import type { Word } from '../contracts/api';

const clipPattern = /^pronunciation\/[a-f0-9]{24}\.mp3$/;
const publicCache = 'wq-public-voice-v1';
const maxClips = 100;
const clipId = (url: URL) =>
  !url.search &&
  !url.hash &&
  !url.username &&
  !url.password &&
  /^https?:$/.test(url.protocol) &&
  /\/pronunciation\/([a-f0-9]{24})\.mp3$/.exec(url.pathname)?.[1];

async function clipDigest(bytes: ArrayBuffer) {
  const digest = new Uint8Array(await window.crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest.subarray(0, 12), (n) => n.toString(16).padStart(2, '0')).join('');
}

// The installed edition may have a read-only MP3 library on this computer.
// A public page, remote phone or unconfigured build must never contact it.
function installedClip(id: string) {
  if (window.location.hostname !== '127.0.0.1' || window.location.protocol !== 'http:') return;
  const port = window.document?.querySelector<HTMLMetaElement>('meta[name="wq-local-voice"]')?.content;
  if (port && /^\d{4,5}$/.test(port) && +port >= 1024 && +port <= 65535 && /^[a-f0-9]{24}$/.test(id)) {
    return 'http://127.0.0.1:' + port + '/voice/' + id + '.mp3';
  }
  return undefined;
}

// Only cache complete content-addressed school recordings. Never persist a
// partial HTTP range, credentials, an arbitrary URL, or a login/error page.
async function verifiedAudio(response: Response | undefined, id: string) {
  if (
    response?.status !== 200 ||
    response.headers.has('content-range') ||
    response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'audio/mpeg'
  )
    return;
  const declared = response.headers.get('content-length');
  const limit = declared === null ? 64000 : Number(declared);
  if (!Number.isSafeInteger(limit) || limit < 1800 || limit > 64000) return;
  let bytes: ArrayBuffer;
  const reader = response.body?.getReader?.();
  if (reader) {
    // Even a response with no length (or an incorrect length) must use bounded memory.
    const buffer = new Uint8Array(limit);
    let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (size + value.byteLength > limit) {
          void reader.cancel().catch(() => {});
          return;
        }
        buffer.set(value, size);
        size += value.byteLength;
      }
    } finally {
      reader.releaseLock();
    }
    if (size < 1800 || (declared !== null && size !== limit)) return;
    bytes = size === limit ? buffer.buffer : buffer.buffer.slice(0, size);
  } else {
    if (declared === null) return;
    bytes = await response.arrayBuffer();
    if (bytes.byteLength !== limit) return;
  }
  if ((await clipDigest(bytes)) === id) return bytes;
  return undefined;
}

async function downloadClip(url: string, id: string, signal: AbortSignal) {
  try {
    const response = await window.fetch(url, {
      signal,
      credentials:
        typeof document !== 'undefined' && document.querySelector?.('meta[name="wq-family-paired"]')
          ? 'same-origin'
          : 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    return await verifiedAudio(response, id);
  } catch {
    return;
  }
}

// Some embedded browsers resolve Cache.put() without retaining the bytes
// across a reload. Keep a bounded, content-addressed fallback for these cases.
// The only keys are public recording digests. Never store a user's lesson.
// Share only public, content-addressed recordings. Cancelling a lesson
// detaches its own listener without terminating a concurrent lesson's fetch.
type SharedFetch = { stop: AbortController; listeners: number; work: Promise<ArrayBuffer | undefined> };
const pendingClips = new Map<string, SharedFetch>();
function loadOne(url: string, id: string, signal: AbortSignal): Promise<ArrayBuffer | undefined> {
  if (signal.aborted) return Promise.resolve(undefined);
  let job = pendingClips.get(url);
  if (!job) {
    const stop = new window.AbortController();
    const work = new Promise<ArrayBuffer | undefined>((resolve) => {
      const timeout = globalThis.setTimeout(() => {
        stop.abort();
        resolve(undefined);
      }, 3200);
      void downloadClip(url, id, stop.signal)
        .then(resolve, () => resolve(undefined))
        .finally(() => globalThis.clearTimeout(timeout));
    });
    job = { stop, listeners: 0, work };
    pendingClips.set(url, job);
    void work.finally(() => {
      if (pendingClips.get(url) === job) pendingClips.delete(url);
    });
  }
  const shared = job;
  shared.listeners++;
  return new Promise((resolve) => {
    let finished = false;
    const off = () => done(undefined);
    function done(bytes?: ArrayBuffer) {
      if (finished) return;
      finished = true;
      signal.removeEventListener('abort', off);
      if (!--shared.listeners && signal.aborted) {
        if (pendingClips.get(url) === shared) pendingClips.delete(url);
        shared.stop.abort();
      }
      resolve(bytes);
    }
    signal.addEventListener('abort', off, { once: true });
    void shared.work.then(done);
  });
}

async function boundedPack(response: Response) {
  const n = response.headers.get('content-length'),
    max = 4 * 1024 * 1024;
  if (n !== null && (!Number.isSafeInteger(Number(n)) || Number(n) <= 0 || Number(n) > max)) return;
  const stream = response.body?.getReader?.();
  if (!stream) return n === null ? undefined : response.arrayBuffer();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const r = await stream.read();
      if (r.done) break;
      size += r.value.length;
      if (size > max) {
        void stream.cancel().catch(() => {});
        return;
      }
      chunks.push(r.value);
    }
  } finally {
    stream.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let cursor = 0;
  for (const part of chunks) {
    bytes.set(part, cursor);
    cursor += part.length;
  }
  return bytes.buffer;
}

const recent = new Map<string, number>();
function touch(id: string) {
  recent.delete(id);
  recent.set(id, Date.now());
  if (recent.size > maxClips * 3) recent.delete(recent.keys().next().value as string);
}
const last = (id: string) => recent.get(id) ?? 0;
function visitTime(k: Request) {
  return last(clipId(new URL(k.url)) || '');
}
async function pruneClips(cache: Cache, keep: Set<string>, free = false) {
  const keys = await cache.keys().catch(() => []);
  const spare = keys
    .filter((k) => !keep.has(clipId(new URL(k.url)) || ''))
    .sort((a, b) => visitTime(a) - visitTime(b));
  const count = free ? 1 : Math.max(0, keys.length - maxClips);
  let removed = 0;
  for (const k of spare.slice(0, count)) if (await cache.delete(k).catch(() => false)) removed++;
  return removed;
}

export async function voiceStorageStats() {
  const unique = new Set<string>();
  let size = 0;
  let cache: Cache | undefined;
  try {
    cache = await window.caches?.open(publicCache);
  } catch {
    /* independent recovery database may remain available */
  }
  if (cache)
    for (const key of await cache.keys()) {
      const id = clipId(new URL(key.url));
      if (id) {
        unique.add(id);
        size += Number((await cache.match(key))?.headers.get('content-length') || 0);
      }
    }
  const db = await alternateStore();
  if (db)
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('clips', 'readonly');
      const cursor = tx.objectStore('clips').openCursor();
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (row) {
          unique.add(String(row.key));
          size += row.value.byteLength ?? 0;
          row.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  return { distinct: unique.size, bytes: size };
}

let alternate: Promise<IDBDatabase | undefined> | undefined;
function alternateStore() {
  if (alternate) return alternate;
  let storage: IDBFactory;
  try {
    storage = window.indexedDB;
  } catch {
    return;
  }
  if (!storage) return;
  const opening = new Promise<IDBDatabase | undefined>((resolve) => {
    let settled = false;
    const finish = (db?: IDBDatabase) => {
      if (settled) {
        db?.close();
        return;
      }
      settled = true;
      window.clearTimeout(timer);
      resolve(db);
    };
    const timer = window.setTimeout(() => finish(), 1200);
    try {
      const request = storage.open('wq-voice-recovery-v1', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('clips');
      request.onerror = request.onblocked = () => finish();
      request.onsuccess = () => {
        const db = request.result;
        const release = () => {
          if (alternate === opening) alternate = undefined;
        };
        db.onversionchange = () => {
          db.close();
          release();
        };
        db.onclose = release;
        finish(db);
      };
    } catch {
      finish();
    }
  });
  alternate = opening;
  // A transient denial must not disable a whole family session.
  void opening.then((db) => {
    if (!db && alternate === opening) alternate = undefined;
  });
  return opening;
}

async function recoveryClip(id: string, bytes?: ArrayBuffer, keep?: Set<string>) {
  if (!/^[a-f0-9]{24}$/.test(id)) return;
  const db = await alternateStore();
  if (!db) return;
  try {
    const copy = await new Promise<ArrayBuffer | undefined>((resolve, reject) => {
      const tx = db.transaction('clips', bytes ? 'readwrite' : 'readonly');
      const clips = tx.objectStore('clips');
      if (bytes) {
        clips.put(bytes, id);
        const list = clips.getAllKeys();
        list.onsuccess = () => {
          let excess = list.result.length - maxClips;
          for (const key of list.result.sort((a, b) => last(String(a)) - last(String(b)))) {
            if (excess <= 0) break;
            if (key !== id && !keep?.has(String(key))) {
              clips.delete(key);
              excess--;
            }
          }
        };
      }
      const read = clips.get(id);
      tx.oncomplete = () => resolve(read.result);
      tx.onabort = () => reject(tx.error);
    });
    if (
      copy instanceof ArrayBuffer &&
      copy.byteLength >= 1800 &&
      copy.byteLength <= 64000 &&
      (await clipDigest(copy)) === id
    )
      return copy;
  } catch (error) {
    if (bytes && (error as Error)?.name === 'QuotaExceededError') throw error;
  }
  return undefined;
}

// Only mirror a group after this browser has actually rejected a verified Blob.
// Keep playing from the local decoder without waiting for the backup.
let currentGroup: string[] = [];
let protectedGroup: string[] | undefined;
async function protectGroup(id: string) {
  const group = currentGroup;
  if (protectedGroup === group || !group.some((url) => clipId(new URL(url)) === id)) return;
  let complete = true;
  const keep = new Set(group.map((url) => clipId(new URL(url)) || ''));
  const cache = await window.caches.open(publicCache);
  for (const url of group) {
    if (currentGroup !== group) break;
    const key = clipId(new URL(url));
    if (!key || (await recoveryClip(key))) continue;
    const bytes = await verifiedAudio(await cache.match(url), key);
    if (!bytes || !(await recoveryClip(key, bytes, keep))) complete = false;
  }
  if (complete && currentGroup === group) protectedGroup = group;
}

export type VoiceStatus = {
  missing?: string[];
  unbundled?: number;
  total: number;
  saved: number;
  state: 'loading' | 'ready' | 'partial' | 'offline' | 'limited' | 'manual' | 'full' | 'unsupported';
};
export type VoiceListener = (progress: VoiceStatus) => void;

export function groupClips(words: readonly Word[]) {
  const names = [...words.map((w) => w.audioUrl), ...words.map((w) => w.exampleAudioUrl)];
  return [...new Set(names.filter((name): name is string => !!name && clipPattern.test(name)))].slice(0, 80);
}

async function prepareClips(
  urls: string[],
  signal: AbortSignal,
  allowDownload: boolean,
  progress: { saved: number; full: boolean; mark: (id: string) => void; manual: boolean },
) {
  let cache: Cache | undefined;
  try {
    cache = await window.caches?.open(publicCache);
  } catch {
    /* Try the independent store. */
  }
  if (!cache && !(await alternateStore())) throw new Error('Voice storage unavailable');
  const keep = new Set(urls.map((url) => clipId(new URL(url)) || ''));
  let index = 0;
  async function worker() {
    while (!signal.aborted && index < urls.length) {
      const url = urls[index++];
      const id = clipId(new URL(url));
      if (!id) continue;
      try {
        try {
          if (cache && (await verifiedAudio(await cache.match(url), id))) {
            progress.mark(id);
            continue;
          }
        } catch {
          /* A denied or unreadable cache can still use IndexedDB. */
        }
        if (await recoveryClip(id)) {
          progress.mark(id);
          continue;
        }
        if (!allowDownload || signal.aborted || progress.full) continue;
        if (signal.aborted) break;
        let bytes = await loadOne(url, id, signal);
        if (!bytes && !signal.aborted) {
          const installed = installedClip(id);
          if (installed) bytes = await loadOne(installed, id, signal);
        }
        if (!bytes || signal.aborted) continue;
        let quota = false;
        if (cache) {
          try {
            await cache.put(
              url,
              new Response(bytes, {
                headers: { 'content-type': 'audio/mpeg', 'content-length': String(bytes.byteLength) },
              }),
            );
            // Successful writes are not proof that the player can read this clip.
            if (await verifiedAudio(await cache.match(url), id)) {
              progress.mark(id);
              continue;
            }
          } catch (error) {
            quota = (error as Error)?.name === 'QuotaExceededError';
            if (quota && progress.manual && !signal.aborted && (await pruneClips(cache, keep, true))) {
              await cache.put(
                url,
                new Response(bytes, {
                  headers: { 'content-type': 'audio/mpeg', 'content-length': String(bytes.byteLength) },
                }),
              );
              if (await verifiedAudio(await cache.match(url), id)) {
                progress.mark(id);
                continue;
              }
            }
          }
        }
        if (signal.aborted) break;
        if (await recoveryClip(id, bytes, keep)) progress.mark(id);
        else if (quota) progress.full = true;
      } catch (error) {
        if ((error as Error)?.name === 'QuotaExceededError') progress.full = true;
      }
    }
  }
  await Promise.all([worker(), worker()]);
  if (signal.aborted || !allowDownload || !cache) return;
  // Eviction is best effort. It must not downgrade an already verified backup.
  await pruneClips(cache, keep);
}

export function prepareBrowserAudio(
  words: readonly Word[],
  apiBase: string,
  report?: VoiceListener,
  manual = false,
) {
  const names = groupClips(words);
  // Course packs are accounted for by their own versioned offline manifest.
  const externalToPack = words.filter(
    (w) => !w.audioUrl || !/(?:^|\/)course-packs\/[a-z0-9_.\/-]+\.mp3$/i.test(w.audioUrl),
  );
  const unbundled = externalToPack.filter((w) => !w.audioUrl || !clipPattern.test(w.audioUrl)).length;
  const total = names.length + unbundled;
  if (!names.length) {
    if (unbundled) report?.({ total, saved: 0, unbundled, state: 'unsupported' });
    return;
  }
  const unsupported = () => {
    report?.({ total, saved: 0, state: 'unsupported' });
  };
  try {
    if (!window.crypto?.subtle || !window.AbortController || !window.fetch) {
      unsupported();
      return;
    }
    const connection = (
      window.navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }
    ).connection;
    const offline = window.navigator.onLine === false;
    const limited = !manual && (connection?.saveData || connection?.effectiveType?.endsWith('2g'));
    if ((offline || limited) && !report) return;
    const base = new URL(apiBase.replace(/\/+$/, '') + '/', window.location.href);
    const urls = names.map((name) => new URL(name, base).href);
    currentGroup = urls;
    const remaining = new Set(names);
    const progress = {
      saved: 0,
      full: false,
      manual,
      mark: (id: string) => {
        if (cancelled || controller.signal.aborted || !remaining.delete('pronunciation/' + id + '.mp3'))
          return;
        touch(id);
        progress.saved++;
        if (progress.saved % 4 === 0 && progress.saved < names.length)
          report?.({ total, saved: progress.saved, unbundled, state: 'loading' });
      },
    };
    const controller = new AbortController();
    let cancelled = false;
    const stop = () => {
      cancelled = true;
      controller.abort();
      if (currentGroup === urls) currentGroup = [];
    };
    const finish = () => {
      if (cancelled) return;
      const state =
        progress.saved === total
          ? 'ready'
          : progress.full
            ? 'full'
            : window.navigator.onLine === false
              ? 'offline'
              : limited
                ? 'limited'
                : 'partial';
      report?.({
        total,
        saved: progress.saved,
        state,
        ...(unbundled ? { unbundled } : {}),
        ...(remaining.size ? { missing: [...remaining] } : {}),
      });
    };
    const timeout = window.setTimeout(() => {
      controller.abort();
      finish();
    }, 20000);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      window.clearTimeout(timeout);
    };
    controller.signal.addEventListener('abort', release, { once: true });
    report?.({ total, saved: 0, state: 'loading' });
    void prepareClips(urls, controller.signal, !offline && !limited, progress)
      .then(() => {
        if (!controller.signal.aborted) finish();
      })
      .catch(() => {
        if (!controller.signal.aborted) unsupported();
      })
      .finally(release);
    return stop;
  } catch {
    unsupported();
    return;
  }
}

// Resolve only our content-addressed public clips. Existing absolute links
// and the same-origin recordings in prepared offline lessons stay intact.
export function learningAudio(word: Word, apiBase: string): Word {
  if (!word.audioUrl || !clipPattern.test(word.audioUrl)) return word;
  return { ...word, audioUrl: apiBase.replace(/\/+$/, '') + '/' + word.audioUrl };
}

export const audioStartDeadline = 3800;
let stopCurrent: (() => void) | undefined;
let unlockOnNextTap = false;
// Some media engines consistently reject Blob MP3s while the same verified
// bytes play through the decoder or the installed library. Learn only after
// a confirmed alternate start, for the lifetime of the current document.
const preferDecoded = new WeakSet<Window>();

export function stopBrowserAudio() {
  stopCurrent?.();
}

export function playBrowserAudio(
  word: Word,
  unavailable?: () => void,
  ready?: () => void,
  speed: 1 | 0.8 = 1,
  apiBase?: string,
  normalSpeed?: () => void,
  interrupted?: () => void,
) {
  stopBrowserAudio();
  let normal = false;
  const rateFallback = () => {
    if (!normal) {
      normal = true;
      normalSpeed?.();
    }
  };
  let media: HTMLAudioElement | undefined;
  let speech: SpeechSynthesis | undefined;
  let stopVoiceWait: (() => void) | undefined;
  let timer: number | undefined;
  let started = false;
  let active = true;
  let usingSpeech = false;
  let localUrl: string | undefined;
  let rejectedBlob = false;
  let decoder: AudioContext | undefined;
  let repair: AbortController | undefined;

  function closeDecoder() {
    const current = decoder;
    decoder = undefined;
    if (current && current.state !== 'closed') void current.close().catch(() => {});
  }

  function pauseMedia() {
    const element = media;
    media = undefined;
    if (element) {
      element.onended = element.onerror = element.onpause = null;
      element.onstalled = element.onwaiting = element.onplaying = element.ontimeupdate = null;
      element.pause();
    }
    if (localUrl) {
      URL.revokeObjectURL(localUrl);
      localUrl = undefined;
    }
  }

  function cancel() {
    if (!active) return;
    active = false;
    stopCurrent = undefined;
    stopVoiceWait?.();
    repair?.abort();
    repair = undefined;
    window.clearTimeout(timer);
    pauseMedia();
    closeDecoder();
    try {
      speech?.cancel();
    } catch {
      /* A disconnected voice must not block the next clip. */
    }
  }

  function fail() {
    if (!active) return;
    unlockOnNextTap = !started;
    cancel();
    unavailable?.();
  }

  function playing() {
    if (!active || started) return;
    started = true;
    if (media && localUrl) preferDecoded.delete(window);
    else if (rejectedBlob && !usingSpeech) preferDecoded.add(window);
    if (media) closeDecoder();
    window.clearTimeout(timer);
    ready?.();
  }

  function tryLocalVoice() {
    if (!active || usingSpeech) return;
    usingSpeech = true;
    closeDecoder();
    window.clearTimeout(timer);
    pauseMedia();
    speakEnglish(true);
  }

  function speakEnglish(waitForList: boolean) {
    if (!active) return;
    try {
      const engine = window.speechSynthesis;
      const list = engine?.getVoices?.();
      if (!list || !window.SpeechSynthesisUtterance) {
        fail();
        return;
      }
      // Edge/Chrome can return an empty array until the first voiceschanged.
      if (
        waitForList &&
        !list.some((v) => v.localService && /^en(?:[-_]|$)/i.test(v.lang)) &&
        typeof engine.addEventListener === 'function'
      ) {
        const resume = (event?: Event) => {
          if (event && !engine.getVoices().some((v) => v.localService && /^en(?:[-_]|$)/i.test(v.lang)))
            return;
          if (!active || !stopVoiceWait) return;
          stopVoiceWait();
          window.clearTimeout(timer);
          speakEnglish(false);
        };
        stopVoiceWait = () => {
          engine.removeEventListener('voiceschanged', resume);
          stopVoiceWait = undefined;
        };
        engine.addEventListener('voiceschanged', resume);
        timer = window.setTimeout(resume, 900);
        return;
      }
      const voices = list.filter((voice) => voice.localService && /^en(?:[-_]|$)/i.test(voice.lang));
      const voice = voices.find((item) => /^en[-_]US$/i.test(item.lang)) ?? voices[0];
      if (!voice) {
        fail();
        return;
      }
      // A standalone "read" is normally spoken in the present tense.
      const lower = word.spelling.toLowerCase();
      // Avoid prompting with an indeterminate stress pattern or reading a unit as letters.
      if (lower === 'present' && word.phonetic?.startsWith('/prɪ')) {
        fail();
        return;
      }
      const spoken =
        lower === 'mm'
          ? word.phonetic === '/m/'
            ? 'hmm'
            : 'millimetre'
          : word.spelling.toLowerCase() === 'read' && word.phonetic === '/red/'
            ? 'red'
            : word.spelling;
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
      utterance.onpause = () => {
        if (!active || speech !== engine) return;
        if (!voiceStarted) { fail(); return; }
        cancel();
        (interrupted ?? unavailable)?.();
      };
      utterance.onerror = fail;
      speech = engine;
      timer = window.setTimeout(fail, 2000);
      engine.speak(utterance);
    } catch {
      fail();
    }
  }

  function playRecording(src: string, fallback: () => void, verifiedBlob = false) {
    if (!active || usingSpeech) return;
    window.clearTimeout(timer);
    let audio: HTMLAudioElement;
    try {
      audio = new Audio(src);
    } catch {
      fallback();
      return;
    }
    media = audio;
    if (speed !== 1) {
      try {
        if (!('preservesPitch' in audio) && typeof normalSpeed === 'function')
          throw new Error('no pitch correction');
        audio.preservesPitch = true;
        audio.defaultPlaybackRate = speed;
        audio.playbackRate = speed;
        if (audio.playbackRate !== speed || !audio.preservesPitch) throw new Error();
      } catch {
        try {
          audio.playbackRate = 1;
        } catch {}
        rateFallback();
      }
    }
    const failed = () => {
      if (!active || media !== audio) return;
      // Do not learn from a cancelled tap, autoplay policy or network error.
      if (!started && verifiedBlob && audio.error?.code === 4) rejectedBlob = true;
      window.clearTimeout(timer);
      pauseMedia();
      if (started) tryLocalVoice();
      else fallback();
    };
    audio.onerror = failed;
    let position = 0;
    let watching = false;
    const checkStall = () => {
      if (!active || media !== audio || !started || audio.ended || watching) return;
      window.clearTimeout(timer);
      watching = true;
      position = audio.currentTime;
      timer = window.setTimeout(() => {
        watching = false;
        if (!active || media !== audio || audio.ended) return;
        if (audio.currentTime > position) {
          checkStall();
          return;
        }
        failed();
      }, 4000);
    };
    audio.onwaiting = audio.onstalled = checkStall;
    audio.ontimeupdate = audio.onplaying = () => {
      // A buffering player may emit timeupdate without advancing. Repeated
      // waiting events must not keep pushing back recovery indefinitely.
      if (media === audio && watching && audio.currentTime > position) {
        watching = false;
        window.clearTimeout(timer);
      }
    };
    audio.onpause = () => {
      // A failed start may send pause before error or play() rejection.
      // Never resume an intentional interruption after playback has begun.
      if (active && media === audio && audio.paused && !audio.ended) {
        if (started) {
          cancel();
          (interrupted ?? unavailable)?.();
        } else failed();
      }
    };
    audio.onended = () => {
      if (media !== audio) return;
      if (started) cancel();
      else failed();
    };
    timer = window.setTimeout(failed, audioStartDeadline);
    try {
      void audio.play().then(() => {
        if (media === audio) playing();
      }, failed);
    } catch {
      failed();
    }
  }

  // Decode verified bytes locally. The HTML player may reject even a valid
  // recording (Blob restrictions, unsupported range reads, interrupted start).
  // A local HTTP helper is not reachable in the browser's offline mode.
  async function decodeRecording(bytes: ArrayBuffer, fallback: () => void) {
    if (!active || usingSpeech) return;
    window.clearTimeout(timer);
    if (!window.AudioContext) {
      fallback();
      return;
    }
    let context: AudioContext;
    try {
      context = decoder ?? new window.AudioContext();
    } catch {
      fallback();
      return;
    }
    decoder = context;
    const failed = () => {
      if (!active || decoder !== context || usingSpeech || started) return;
      window.clearTimeout(timer);
      closeDecoder();
      fallback();
    };
    timer = window.setTimeout(failed, 2200);
    try {
      const [buffer] = await Promise.all([context.decodeAudioData(bytes), context.resume()]);
      if (!active || usingSpeech || context !== decoder) return;
      if (context.state !== 'running' || !buffer.duration) {
        failed();
        return;
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = 1;
      if (speed !== 1) rateFallback();
      source.connect(context.destination);
      source.onended = () => {
        if (context === decoder) cancel();
      };
      source.start();
      playing();
    } catch {
      failed();
    }
  }

  async function decodeCached(bytes: ArrayBuffer, id: string | false | undefined, fallback: () => void) {
    if (!active || usingSpeech) return;
    if (id) void protectGroup(id).catch(() => {});
    // decodeAudioData takes ownership of the buffer. Determine the local
    // lesson recording ID before handing it to the decoder.
    let key = id;
    if (!key) {
      try {
        key = await clipDigest(bytes);
      } catch {
        /* No local mirror. */
      }
    }
    if (!active || usingSpeech) return;
    void decodeRecording(bytes, () => {
      const installed = key && installedClip(key);
      if (installed) playRecording(installed, fallback);
      else fallback();
    });
  }

  // If the first tap beats preloading, media playback and cache lookup can
  // both fail. Fetch the full clip only from the configured public library.
  // Never use a draft's arbitrary remote URL for this additional request.
  async function recoverMissing(url: URL, id: string) {
    if (!active || usingSpeech || started) return;
    window.clearTimeout(timer);
    const installed = installedClip(id);
    const finish = () => {
      if (installed) playRecording(installed, tryLocalVoice);
      else tryLocalVoice();
    };
    if (!window.fetch || !window.AbortController || !window.crypto?.subtle) {
      finish();
      return;
    }
    const sources: string[] = [];
    if (apiBase && window.navigator.onLine !== false) {
      try {
        const base = new URL(apiBase.replace(/\/+$/, '') + '/', window.location.href);
        if (url.href === new URL('pronunciation/' + id + '.mp3', base).href) sources.push(url.href);
      } catch {
        /* Invalid server configuration cannot redirect a voice request. */
      }
    }
    if (installed) sources.unshift(installed);
    if (!sources.length) {
      finish();
      return;
    }
    const request = new window.AbortController();
    repair = request;
    const failed = () => {
      if (!active || repair !== request) return;
      repair = undefined;
      request.abort();
      window.clearTimeout(timer);
      finish();
    };
    for (const src of sources) {
      const bytes = await loadOne(src, id, request.signal);
      if (!active || repair !== request) return;
      if (bytes) {
        repair = undefined;
        void decodeRecording(bytes, finish);
        return;
      }
    }
    failed();
  }

  // A browser may reject a media range request even when a complete recording
  // has been prepared. Keep lesson assets and verified public clips separate.
  async function retryPreparedAudio(cacheFirst = false) {
    let attempted = false;
    let missing: () => void = tryLocalVoice;
    const miss = () => {
      if (!active || usingSpeech || attempted) return;
      attempted = true;
      if (cacheFirst && !started && word.audioUrl && window.navigator.onLine !== false) {
        window.clearTimeout(timer);
        pauseMedia();
        playRecording(word.audioUrl, missing);
      } else missing();
    };
    if (!active || started || !word.audioUrl) {
      tryLocalVoice();
      return;
    }
    try {
      const url = new URL(word.audioUrl, window.location.href);
      const path = /^(.*\/)(?:static\/)?course-packs\/[a-z0-9_./-]+\.mp3$/i.exec(url.pathname);
      const id = clipId(url);
      if (!id && (url.origin !== window.location.origin || !path || url.search || url.hash)) {
        tryLocalVoice();
        return;
      }
      window.clearTimeout(timer);
      pauseMedia();
      if (id) missing = () => void recoverMissing(url, id);
      timer = window.setTimeout(miss, cacheFirst ? 180 : 1800);
      let bytes: ArrayBuffer | undefined;
      if (id) {
        try {
          const cached = await window.caches?.match(url.href, { cacheName: publicCache });
          bytes = await verifiedAudio(cached, id);
        } catch {
          /* The installed library also works without browser storage. */
        }
        if (!bytes && active && !attempted) bytes = await recoveryClip(id);
      } else if (path) {
        const base = path[1].endsWith('/static/') ? path[1].slice(0, -7) : path[1];
        const cached = await window.caches?.match(url.href, {
          cacheName: 'wq-course-assets-v1:' + url.origin + base,
        });
        const type = cached?.headers.get('Content-Type');
        if (cached?.status === 200 && (!type || /^(audio\/|application\/octet-stream)/i.test(type))) {
          bytes = await boundedPack(cached);
        }
      }
      if (!active || usingSpeech || attempted) return;
      if (!bytes?.byteLength || bytes.byteLength > 4 * 1024 * 1024) {
        miss();
        return;
      }
      // Already have a complete clip. Never download it a second time to
      // recover from a decoder error.
      missing = tryLocalVoice;
      window.clearTimeout(timer);
      const data = bytes;
      const playBlob = (fallback: () => void) => {
        if (!active || usingSpeech) return;
        try {
          localUrl = URL.createObjectURL(new Blob([data], { type: 'audio/mpeg' }));
          playRecording(localUrl, fallback, !!id);
        } catch {
          fallback();
        }
      };
      if (id) touch(id);
      if (id && preferDecoded.has(window)) {
        // The decoder can detach its argument. Retain a fresh Blob fallback
        // if that decoder or the optional local player becomes unavailable.
        void decodeCached(data.slice(0), id, () => playBlob(miss));
      } else playBlob(() => void decodeCached(data, id, miss));
    } catch {
      miss();
    }
  }

  stopCurrent = cancel;
  try {
    // A previous failed start may have lost the user gesture during a
    // storage lookup. Resume the decoder on the next tap, before any await.
    if (unlockOnNextTap && window.AudioContext) {
      unlockOnNextTap = false;
      try {
        decoder = new window.AudioContext();
        void decoder.resume().catch(() => {});
      } catch {
        closeDecoder();
      }
    }
    // Some browsers enumerate installed voices asynchronously on the first call.
    try {
      window.speechSynthesis?.getVoices?.();
    } catch {
      /* media still works */
    }
    if (word.audioUrl && window.location?.href) {
      const offline = window.navigator?.onLine === false;
      // Optional caches may be blocked even when ordinary playback works.
      let cacheFirst = false;
      try {
        cacheFirst =
          !!clipId(new URL(word.audioUrl, window.location.href)) &&
          (offline || !!(window.caches && window.crypto?.subtle));
      } catch {
        /* Keep the original recording as the primary source. */
      }
      if (cacheFirst || (offline && /\/course-packs\/.+\.mp3$/.test(word.audioUrl))) {
        void retryPreparedAudio(!offline);
        return cancel;
      }
    }
    if (!word.audioUrl || /^https?:\/\/dict\.youdao\.com\//i.test(word.audioUrl)) tryLocalVoice();
    else playRecording(word.audioUrl, () => void retryPreparedAudio());
  } catch {
    void retryPreparedAudio();
  }
  return cancel;
}
