import type { Word } from '../domain/types';
import scenes from '../data/pep-scenes-v1.json';
import lessons from '../data/lesson-speech-v1.json';
import cues from '../data/pep-usage-v1.json';
import forms from '../data/pep-example-forms-v1.json';
import { recordingPhonetic, schoolPhonetic } from '../data/pep-phonetics';

// The same spelling can mean different things in different units (e.g.
// "orange" the fruit and the colour). Only pair an exact editorial match.
// Preserve the stored textbook, teachers' edits and issued question snapshots.
const index = new Map<string, { en: string; zh: string; clip: string; spoken: string }>();
const clips = new Set<string>();
const bySpelling=new Map<string,Set<string>>();
function includePronunciation(spelling:string,clip:string){
 const key=spelling.normalize('NFC');
 const list=bySpelling.get(key)??new Set<string>();
 list.add(clip);bySpelling.set(key,list);
}
for (const [spelling, meaning, en, zh, clip, spoken] of scenes) {
  clips.add(clip);
  includePronunciation(spelling,clip);
  clips.add(spoken);
  index.set(spelling + '\0' + meaning, { en, zh, clip, spoken });
}

// Sample and themed lessons use their own authored examples. Keep a recording
// only for the exact seed identity, spelling and sense that it was made for.
const lessonAudio = new Map(lessons.map(([id, spelling, meaning, example, clip, spoken]) => {
  clips.add(clip);
  includePronunciation(spelling,clip);
  clips.add(spoken);
  return [id, { spelling, meaning, example, clip, spoken }] as const;
}));

// An editor's new sentence must not inherit a note for another example.
const examples = new Map(forms.map(([spelling, meaning, en, phrase, note]) =>
  [[spelling, meaning, en].join('\0'), { phrase, note }]));

const usage = new Map(cues.map(([spelling, meaning, cue]) => [spelling + '\0' + meaning, cue]));

const contrasts = new Map<string, { spelling: string; cue: string }[]>();
for (const [spelling, meaning, cue] of cues) {
  const items = contrasts.get(meaning) ?? [];
  items.push({ spelling, cue });
  contrasts.set(meaning, items);
}

// Overlapping textbook meanings can be phrased differently across units.
// A comparison only explains the response; it never changes grading.
// Keep these explicit pairs narrow to avoid merging unrelated translations.
for (const [first, second] of [
  ['照看', '照顾'],
  ['使……失望（动词）', '使失望'],
  ['注意力', '注意'],
  ['属于；适合', '属于……'],
  ['依靠；取决于', '依靠……'],
  ['坚持；棍棒', '坚持……'],
  ['处理', '处理；应对'],
  ['加热', '加热；热身'],
  ['测量', '测量；尺寸'],
  ['发明', '发明（动词）'],
  ['毕业', '毕业（动词）'],
  ['推荐', '推荐；建议'],
  ['女士', '夫人；女士'],
  ['性格', '角色；性格'],
  ['孩子', '孩子（单数）'],
  ['工作', '工作；做功课'],
  ['说', '说（某种语言）'],
  ['听', '听……'],
  ['打开', '打开（设备）'],
  ['关掉', '关掉（设备）'],
  ['旅行', '旅行；游历'],
  ['许多', '许多；大量'],
  ['山', '山（用于山名前）'],
  ['工厂', '工厂；植物'],
]) {
  const linked = [...(contrasts.get(first) ?? []), ...(contrasts.get(second) ?? [])];
  contrasts.set(first, linked);
  contrasts.set(second, linked);
}

// Disambiguate a Chinese prompt in Chinese. The unit/retention tests store
// the cue with the reserved paper, never deriving it from a later edit.
export function schoolUsage(word: Pick<Word, 'id' | 'spelling' | 'meaning' | 'example'>) {
  if (!word.id.startsWith('pep-g')) return;
  const key = word.spelling + '\0' + word.meaning;
  if (word.example && index.get(key)?.en !== word.example) return;
  return usage.get(key);
}

// Call only while grading a completed paper. Keep the reserved clue even
// if the catalogue changes. A different word is explained only when the
// submitted text actually matches it and the original clue still agrees.
export function gradedUsage(word: { spelling: string; meaning: string; usageCue?: string }, answer: string) {
  if (!word.usageCue) return {};
  const label = (text: string) => text.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ').replace(/[’‘ʼ]/g, "'");
  const canonical = usage.get(word.spelling + '\0' + word.meaning);
  const other = canonical === word.usageCue ? contrasts.get(word.meaning)?.find(item =>
    item.spelling !== word.spelling && label(item.spelling) === label(answer)) : undefined;
  return { usageCue: word.usageCue, ...(other ? { answerCue: other.cue } : {}) };
}

export function publishedPronunciation(key: string) {
  return clips.has(key);
}

export function wordAudioUrl(spelling: string): string {
  const list=bySpelling.get(spelling.normalize('NFC'));
  return list?.size===1?'pronunciation/'+[...list][0]+'.mp3':'';
}

export function toPublicWord(word: Word) {
  const scene = word.id.startsWith('pep-g') ? index.get(word.spelling + '\0' + word.meaning) : undefined;
  const authored = lessonAudio.get(word.id);
  const lesson = authored && authored.spelling === word.spelling && authored.meaning === word.meaning ? authored : undefined;
  const clip = scene?.clip ?? lesson?.clip;
  const usageCue = schoolUsage(word);
  const example = word.example || scene?.en || '';
  const form = scene && example === scene.en ? examples.get([word.spelling, word.meaning, example].join('\0')) : undefined;
  const reference = scene && !word.phonetic ? recordingPhonetic(scene.clip) : undefined;
  return {
    id: word.id,
    unitId: word.unitId,
    spelling: word.spelling,
    phonetic: reference ?? (scene ? schoolPhonetic(word.spelling, word.phonetic) : word.phonetic),
    ...(reference ? { recordingPhonetic: true } : {}),
    ...(form ? { exampleForm: form } : {}),
    meaning: word.meaning,
    usageCue,
    ...(usageCue ? { usageContrasts: contrasts.get(word.meaning)?.filter(row => row.spelling !== word.spelling) } : {}),
    example,
    audioUrl: clip ? 'pronunciation/' + clip + '.mp3' : wordAudioUrl(word.spelling),
    ...(lesson && example === lesson.example ? { exampleAudioUrl: 'pronunciation/' + lesson.spoken + '.mp3' } : {}),
    ...(scene && example === scene.en ? { exampleZh: scene.zh, exampleAudioUrl: 'pronunciation/' + scene.spoken + '.mp3' } : {}),
  };
}
