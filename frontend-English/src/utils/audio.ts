import type { VoiceListener } from './browser-audio';
import type { Word } from '../types/api';
import { BASE_URL } from '../api/http';
import { learningAudio, prepareBrowserAudio, playBrowserAudio } from './browser-audio';

export { stopBrowserAudio as stopWordAudio } from './browser-audio';

export function prepareWordAudio(words: readonly Word[], report?: VoiceListener, manual = false) {
  return prepareBrowserAudio(words, BASE_URL, report, manual);
}

export function playWordAudio(word: Word, unavailable?: () => void, ready?: () => void, speed: 1 | 0.8 = 1, normalSpeed?:()=>void, _interrupted?:()=>void) {
  return playBrowserAudio(learningAudio(word, BASE_URL), unavailable, ready, speed, BASE_URL, normalSpeed, _interrupted);
}
