import type { VoiceListener } from './browser-audio';
import type { Word } from '../types/api';
import { BASE_URL } from '../api/http';
// #ifdef MP-WEIXIN
import { cachedMiniVoice, prepareMiniVoice } from './mini-voice';
import { groupClips } from './browser-audio';
// #endif
import { learningAudio, audioStartDeadline, prepareBrowserAudio, playBrowserAudio, stopBrowserAudio } from './browser-audio';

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

export function prepareWordAudio(words: readonly Word[], report?: VoiceListener, manual = false) {
  // #ifdef H5
  return prepareBrowserAudio(words, BASE_URL, report, manual);
  // #endif
  // #ifdef MP-WEIXIN
  return prepareMiniVoice(groupClips(words), BASE_URL, report, manual);
  // #endif
  // #ifndef H5
  return undefined;
  // #endif
}

export function playWordAudio(input: Word, unavailable?: () => void, ready?: () => void, speed: 1 | 0.8 = 1, normalSpeed?:()=>void, interrupted?:()=>void) {
  const word = learningAudio(input, BASE_URL);
  // #ifdef H5
  return playBrowserAudio(word, unavailable, ready, speed, BASE_URL, normalSpeed, interrupted);
  // #endif
  // #ifndef H5
  stopWordAudio();
  let player: UniApp.InnerAudioContext | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = true;
  let started = false;
  function disposePlayer() {
    const old = player;
    player = undefined;
    clearTimeout(timer);
    try { old?.stop(); } catch { /* already stopped */ }
    try { old?.destroy(); } catch { /* already disposed */ }
  }
  function cancel() {
    if (!active) return;
    active = false;
    stopNative = undefined;
    disposePlayer();
  }
  // Never send an old or teacher-entered word to an external dictionary.
  const source=word.audioUrl||'';
  const base=BASE_URL.replace(/\/+$/,'');
  const remote=/^\/static\/course-packs\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.mp3$/.test(source) ||
    (source.startsWith(base+'/') && /^pronunciation\/[a-f0-9]{24}\.mp3$/.test(source.slice(base.length+1))) ? source : '';
  let installed = '';
  // #ifdef MP-WEIXIN
  installed = cachedMiniVoice(input.audioUrl);
  // #endif
  // #ifdef APP-PLUS
  const clip = /^pronunciation\/([a-f0-9]{24})\.mp3$/.exec(input.audioUrl || '')?.[1] ?? '';
  if (clip) installed = '/static/pronunciation/' + clip.slice(0, 2) + '/' + clip + '.mp3';
  // #endif
  function play(src: string) {
    let current: UniApp.InnerAudioContext | undefined;
    function pausedByDevice() {
      // An OS audio interruption is not a broken file. Never restart a new
      // stream behind a call, or let a stale player's event cancel a replay.
      if (!active || player !== current) return;
      cancel();
      if (interrupted) interrupted();
      else if (unavailable) unavailable();
      else uni.showToast({ title: '声音被打断了，点一下再听', icon: 'none' });
    }
    function fail() {
      if (!active || player !== current) return;
      if (!started && installed && remote && src === installed) {
        // A newer textbook can reference a recording added after installation.
        disposePlayer();
        play(remote);
        return;
      }
      cancel();
      if (unavailable) unavailable();
      else uni.showToast({ title: '暂时无法播放发音', icon: 'none' });
    }
    try {
      const audio = uni.createInnerAudioContext();
      player = current = audio;
      let ordinary=false;
      let buffering=false, lastPosition=0;
      const advance = () => {
        if (!active || player !== audio || !buffering || !(audio.currentTime > lastPosition)) return;
        buffering=false;
        clearTimeout(timer);
      };
      audio.onTimeUpdate?.(advance);
      audio.onWaiting?.(() => {
        // Before the first play, the existing start deadline owns the retry.
        // Repeated waiting/time events without progress cannot extend it.
        if (!active || player !== audio || !started || buffering) return;
        buffering=true;
        lastPosition=audio.currentTime || 0;
        timer=setTimeout(() => {
          if (!active || player !== audio || !buffering) return;
          buffering=false;
          if (!(audio.currentTime > lastPosition)) pausedByDevice();
        },4000);
      });
      audio.onPlay(() => {
        if (!active || player !== audio) return;
        if (started) { advance(); return; }
        started = true;
        clearTimeout(timer);
        ready?.();
        if(ordinary)normalSpeed?.();
      });
      audio.onError(fail);
      audio.onPause?.(pausedByDevice);
      audio.onStop?.(pausedByDevice);
      audio.onEnded(() => {
        if (player !== audio) return;
        if (started) cancel();
        else fail();
      });
      timer = setTimeout(fail, audioStartDeadline);
      audio.src = src;
      if (player !== audio) return;
      if (speed !== 1) {
        try { audio.playbackRate = speed; ordinary=Math.abs(Number(audio.playbackRate)-speed)>.02 || !Number.isFinite(Number(audio.playbackRate)); } catch { ordinary=true; }
      }
      audio.play();
    } catch { fail(); }
  }
  stopNative = cancel;
  if(!installed && !remote){cancel();unavailable?.();return cancel;}
  play(installed || remote);
  return cancel;
  // #endif
}
