import type { Word } from '../types/api';
import { BASE_URL } from '../api/http';
import { learningAudio, audioStartDeadline, playBrowserAudio, stopBrowserAudio } from './browser-audio';

// #ifndef H5
let stopNative: (() => void) | undefined;
// #endif

export function stopWordAudio() {
  // #ifdef H5
  stopBrowserAudio();
  // #endif
  // #ifndef H5
  stopNative?.();
  // #endif
}

export function playWordAudio(input: Word, unavailable?: () => void, ready?: () => void) {
  const word = learningAudio(input, BASE_URL);
  // #ifdef H5
  return playBrowserAudio(word, unavailable, ready);
  // #endif
  // #ifndef H5
  stopWordAudio();
  let player: UniApp.InnerAudioContext | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = true;
  let started = false;
  function cancel() {
    if (!active) return;
    active = false;
    stopNative = undefined;
    clearTimeout(timer);
    try { player?.stop(); } catch { /* already stopped */ }
    try { player?.destroy(); } catch { /* already disposed */ }
  }
  function fail() {
    if (!active) return;
    cancel();
    if (unavailable) unavailable();
    else uni.showToast({ title: '暂时无法播放发音', icon: 'none' });
  }
  stopNative = cancel;
  try {
    const nativeAudio = uni.createInnerAudioContext();
    player = nativeAudio;
    nativeAudio.onPlay(() => {
      if (!active || started) return;
      started = true;
      clearTimeout(timer);
      ready?.();
    });
    nativeAudio.onError(fail);
    nativeAudio.onEnded(cancel);
    timer = setTimeout(fail, audioStartDeadline);
    nativeAudio.src = word.audioUrl || 'https://dict.youdao.com/dictvoice?audio=' + encodeURIComponent(word.spelling) + '&type=2';
    nativeAudio.play();
  } catch { fail(); }
  return cancel;
  // #endif
}
