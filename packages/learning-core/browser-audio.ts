import type { Word } from '../contracts/api';

// Resolve only our content-addressed public clips. Existing absolute links
// and the same-origin recordings in prepared offline lessons stay intact.
export function learningAudio(word: Word, apiBase: string): Word {
  if (!word.audioUrl || !/^pronunciation\/[a-f0-9]{24}\.mp3$/.test(word.audioUrl)) return word;
  return { ...word, audioUrl: apiBase.replace(/\/+$/, '') + '/' + word.audioUrl };
}

export const audioStartDeadline = 3800;
let stopCurrent: (() => void) | undefined;

export function stopBrowserAudio() {
  stopCurrent?.();
}

export function playBrowserAudio(word: Word, unavailable?: () => void, ready?: () => void) {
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
    const failed = () => { if (active && media === audio) fallback(); };
    audio.onerror = failed;
    audio.onended = () => { if (media === audio) cancel(); };
    timer = window.setTimeout(failed, audioStartDeadline);
    void audio.play().then(() => { if (media === audio) playing(); }, failed);
  }

  // A browser may reject a media range request even when a complete lesson MP3
  // is cached. Retry only a same-origin course file from this app's own cache.
  async function retryPreparedAudio() {
    if (!active || started || !word.audioUrl || !window.caches) { tryLocalVoice(); return; }
    try {
      const url = new URL(word.audioUrl, window.location.href);
      const path = /^(.*\/)(?:static\/)?course-packs\/[a-z0-9_./-]+\.mp3$/i.exec(url.pathname);
      if (url.origin !== window.location.origin || !path || url.search || url.hash) { tryLocalVoice(); return; }
      window.clearTimeout(timer);
      pauseMedia();
      timer = window.setTimeout(tryLocalVoice, 1800);
      const base = path[1].endsWith('/static/') ? path[1].slice(0, -7) : path[1];
      const cached = await window.caches.match(url.href, { cacheName: 'wq-course-assets-v1:' + url.origin + base });
      const blob = cached?.status === 200 ? await cached.blob() : undefined;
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
    playRecording(word.audioUrl ||
      'https://dict.youdao.com/dictvoice?audio=' + encodeURIComponent(word.spelling) + '&type=2', retryPreparedAudio);
  } catch { void retryPreparedAudio(); }
  return cancel;
}
