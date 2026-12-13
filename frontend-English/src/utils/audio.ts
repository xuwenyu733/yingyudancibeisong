import type { Word } from '../types/api';
import { BASE_URL } from '../api/http';
import { learningAudio, playBrowserAudio } from './browser-audio';

export { stopBrowserAudio as stopWordAudio } from './browser-audio';

export function playWordAudio(word: Word, unavailable?: () => void, ready?: () => void) {
  return playBrowserAudio(learningAudio(word, BASE_URL), unavailable, ready);
}
