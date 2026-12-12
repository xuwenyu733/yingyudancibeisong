import type { Word } from '../contracts/api';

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

  function pauseMedia() {
    const element = media;
    media = undefined;
    if (!element) return;
    element.onended = element.onerror = null;
    element.pause();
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
      const utterance = new SpeechSynthesisUtterance(word.spelling);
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

  stopCurrent = cancel;
  try {
    // Some browsers enumerate installed voices asynchronously on the first call.
    try { window.speechSynthesis?.getVoices?.(); } catch { /* media still works */ }
    const audio = new Audio(word.audioUrl ||
      'https://dict.youdao.com/dictvoice?audio=' + encodeURIComponent(word.spelling) + '&type=2');
    media = audio;
    audio.onerror = tryLocalVoice;
    audio.onended = () => { if (media === audio) cancel(); };
    timer = window.setTimeout(tryLocalVoice, audioStartDeadline);
    void audio.play().then(() => { if (media === audio) playing(); }, tryLocalVoice);
  } catch { tryLocalVoice(); }
  return cancel;
}
