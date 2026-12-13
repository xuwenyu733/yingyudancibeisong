import type { Word } from '../domain/types';
import scenes from '../data/pep-scenes-v1.json';
import cues from '../data/pep-usage-v1.json';
import { schoolPhonetic } from '../data/pep-phonetics';

// The same spelling can mean different things in different units (e.g.
// "orange" the fruit and the colour). Only pair an exact editorial match.
// Preserve the stored textbook, teachers' edits and issued question snapshots.
const index = new Map<string, { en: string; zh: string; clip?: string }>();
const clips = new Set<string>();
for (const [spelling, meaning, en, zh, clip] of scenes) {
  if (clip) clips.add(clip);
  index.set(spelling + '\0' + meaning, { en, zh, clip });
}

const usage = new Map(cues.map(([spelling, meaning, cue]) => [spelling + '\0' + meaning, cue]));

const contrasts = new Map<string, { spelling: string; cue: string }[]>();
for (const [spelling, meaning, cue] of cues) {
  const items = contrasts.get(meaning) ?? [];
  items.push({ spelling, cue });
  contrasts.set(meaning, items);
}

// Disambiguate a Chinese prompt in Chinese. The unit/retention tests store
// the cue with the reserved paper, never deriving it from a later edit.
export function schoolUsage(word: Pick<Word, 'id' | 'spelling' | 'meaning' | 'example'>) {
  if (!word.id.startsWith('pep-g')) return;
  const key = word.spelling + '\0' + word.meaning;
  if (word.example && index.get(key)?.en !== word.example) return;
  return usage.get(key);
}

export function publishedPronunciation(key: string) {
  return clips.has(key);
}

export function wordAudioUrl(spelling: string): string {
  return `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(spelling)}&type=2`;
}

export function toPublicWord(word: Word) {
  const scene = word.id.startsWith('pep-g') ? index.get(word.spelling + '\0' + word.meaning) : undefined;
  const usageCue = schoolUsage(word);
  const example = word.example || scene?.en || '';
  return {
    id: word.id,
    unitId: word.unitId,
    spelling: word.spelling,
    phonetic: scene ? schoolPhonetic(word.spelling, word.phonetic) : word.phonetic,
    meaning: word.meaning,
    usageCue,
    ...(usageCue ? { usageContrasts: contrasts.get(word.meaning)?.filter(row => row.spelling !== word.spelling) } : {}),
    example,
    audioUrl: scene?.clip ? 'pronunciation/' + scene.clip + '.mp3' : wordAudioUrl(word.spelling),
    ...(scene && example === scene.en ? { exampleZh: scene.zh, exampleAudioUrl: wordAudioUrl(example) } : {}),
  };
}
