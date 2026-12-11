import type { Word } from '../types/api';

let playSequence = 0;

// #ifdef H5
let browserPlayer: HTMLAudioElement | null = null;
// #endif
// #ifndef H5
let nativePlayer: UniApp.InnerAudioContext | null = null;
// #endif

export function stopWordAudio() {
  ++playSequence;
  // #ifdef H5
  const browserAudio = browserPlayer;
  browserPlayer = null;
  if (browserAudio) {
    browserAudio.onerror = null;
    browserAudio.pause();
  }
  // #endif
  // #ifndef H5
  const nativeAudio = nativePlayer;
  nativePlayer = null;
  nativeAudio?.stop();
  nativeAudio?.destroy();
  // #endif
}

export function playWordAudio(word: Word, unavailable?: () => void, ready?: () => void) {
  stopWordAudio();
  const request = playSequence;
  const url = word.audioUrl || `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word.spelling)}&type=2`;
  let unavailableReported = false;
  const failed = () => {
    if (request !== playSequence || unavailableReported) return;
    unavailableReported = true;
    if (unavailable) unavailable();
    else uni.showToast({ title: '暂时无法播放发音', icon: 'none' });
  };

  // #ifdef H5
  try {
    const browserAudio = new Audio(url);
    browserPlayer = browserAudio;
    const onError = () => { if (browserPlayer === browserAudio) failed(); };
    browserAudio.onerror = onError;
    void browserAudio.play().then(() => {
      if (browserPlayer === browserAudio && !unavailableReported) ready?.();
    }, onError);
  } catch { failed(); }
  // #endif

  // #ifndef H5
  try {
    const nativeAudio = uni.createInnerAudioContext();
    nativePlayer = nativeAudio;
    nativeAudio.onPlay(() => { if (nativePlayer === nativeAudio && !unavailableReported) ready?.(); });
    nativeAudio.onError(() => { if (nativePlayer === nativeAudio) failed(); });
    nativeAudio.src = url;
    nativeAudio.play();
  } catch { failed(); }
  // #endif
  return () => { if (request === playSequence) stopWordAudio() };
}
