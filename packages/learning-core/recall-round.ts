import { computed, ref } from '@client/utils/reactivity';
import { phraseRecall } from './phrase-recall';
import { spellingRecall } from './spelling-recall';

export interface RecallWord {
  spelling: string;
  meaning: string;
  example?: string | null;
  exampleZh?: string | null;
  exampleForm?: {phrase: string; note: string} | null;
  exampleAudioUrl?: string;
}
export type RecallMode = 'letters' | 'phrase';

export function optionName(value: string) {
  return value === ' ' ? '空格' : value === '-' ? '连字符 -' : value === "'" ? "撇号 '" : value;
}

// An optional local activity. Nothing here can edit a practice answer, trigger
// submission, grant points or store information about a learner.
export function useRecallRound(source: () => RecallWord) {
  const spelling = computed(() => spellingRecall(source()));
  const phrase = computed(() => phraseRecall(source()));
  const mode = ref<RecallMode>('letters');
  const picks = ref<number[]>([]);
  const guess = ref('');
  const letters = computed(() => mode.value === 'letters');
  const ordered = computed(() => picks.value.map(i => phrase.value?.pieces[i] ?? ''));
  const atEnd = computed(() => !!phrase.value && ordered.value.length === phrase.value.pieces.length);
  const firstMismatch = computed(() => ordered.value.findIndex((word,i)=>word !== phrase.value?.pieces[i]));
  const solved = computed(() => letters.value
    ? !!guess.value && guess.value === spelling.value?.missing
    : atEnd.value && firstMismatch.value === -1);
  const message = computed(() => {
    if (letters.value) {
      if (solved.value) return spelling.value?.tip ?? '';
      return guess.value ? '再试试，想想空缺处是什么。' : '';
    }
    if (solved.value) return '和原句一样！读一遍完整的句子吧。';
    if (atEnd.value) return '与原句的第 ' + (firstMismatch.value+1) + ' 处不同。可以从这里重新排。';
    return '';
  });
  function begin(next: RecallMode) {
    mode.value = next;
    picks.value = [];
    guess.value = '';
  }
  function choose(option: string) {
    if (letters.value && !solved.value && spelling.value?.options.includes(option)) guess.value=option;
  }
  function pick(index: number) {
    if (!letters.value && !solved.value && phrase.value?.order.includes(index) && !picks.value.includes(index)) {
      picks.value = [...picks.value,index];
    }
  }
  function undo() {
    if (!solved.value) picks.value = picks.value.slice(0,atEnd.value && firstMismatch.value>=0 ? firstMismatch.value : -1);
  }
  return { spelling, phrase, mode, letters, picks, ordered, atEnd, guess, solved, message, begin, choose, pick, undo };
}
