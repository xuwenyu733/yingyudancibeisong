import { computed, ref } from 'vue';
import { startPractice, submitSession } from '../api';
import type { PracticeExercise, PracticeWord, SessionResult } from '../types/api';
import { forgetPractice, readPractice, rememberPracticeChild, writePractice, type PracticeDraft } from './practice-storage';
import { playWordAudio, stopWordAudio } from './audio';
import { errorMessage } from './format';

type PracticeRequest = Parameters<typeof startPractice>[0];
const normalizeSpelling = (value: string) => value.trim().toLowerCase().replace(/\s+/g, '');
const matchesSpelling = (answer: string, expected: string) => answer.trim() === expected.trim() || normalizeSpelling(answer) === normalizeSpelling(expected.split('/')[0]);
const captions: Record<PracticeExercise, string> = { read: '看单词，选中文', listen: '听发音，选中文', spell: '看中文，选正确拼写', write: '看提示，写出英文' };
const expressions: Record<string, string> = {
  learn: 'learn → learned → learning · learn English（学英语）',
  study: 'study → studies → studied · study for a test（为考试学习）',
  review: 'review → reviewed · review the words（复习单词）',
  make: 'make → made → making · make a plan（制订计划）',
  take: 'take → took → taken · take notes（记笔记）',
  go: 'go → went → gone · go to school（去上学）',
  write: 'write → wrote → written · write a letter（写信）',
  read: 'read（现在式 /riːd/）→ read（过去式 /red/）· read aloud（朗读）',
  help: 'help → helped · help with homework（帮忙做作业）',
  work: 'work → worked · work together（一起合作）',
  play: 'play → played · play basketball（打篮球）',
  practice: 'practice → practiced · practice speaking（练习口语）',
};
const pictures: Record<string, string> = { 苹果: '🍎', 香蕉: '🍌', 鸟: '🐦', 狗: '🐶', 猫: '🐱', 学校: '🏫', 书: '📘', 铅笔: '✏️', 水: '💧', 牛奶: '🥛', 鱼: '🐟', 草莓: '🍓', 鸡蛋: '🥚', 红色: '🔴', 蓝色: '🔵', 黄色: '🟡' };

export function usePractice(onResult: (result: SessionResult, wrong: { word: PracticeWord; userAnswer: string }[]) => void) {
  const draft = ref<PracticeDraft | null>(null);
  const typed = ref('');
  const listeningFallback = ref(false);
  const error = ref('');
  const loading = ref(true);
  const saving = ref(false);
  const saveFailed = ref(false);
  const storageFailed = ref(false);
  let active = true;
  let track = '';
  let request: PracticeRequest = { mode: 'normal' };
  const title = ref('单词练习');
  const currentStep = computed(() => draft.value?.steps[draft.value.cursor]);
  const word = computed(() => currentStep.value && draft.value?.words[currentStep.value.word]);
  const exercise = computed<PracticeExercise>(() => listeningFallback.value ? 'read' : word.value?.exercise ?? 'read');
  const prompt = computed(() => captions[exercise.value]);
  const expected = computed(() => exercise.value === 'spell' || exercise.value === 'write' ? word.value?.spelling : word.value?.meaning);
  const options = computed(() => {
    if (!word.value || exercise.value === 'write' || !draft.value) return [];
    const field = exercise.value === 'spell' ? 'spelling' : 'meaning';
    const answer = word.value[field];
    const support = field === 'meaning' ? ['苹果', '书', '铅笔'] : ['book', 'school', 'apple', 'happy'];
    const middle = field === 'spelling' && answer.length > 2 ? [answer.slice(0, -1), answer + 's', answer[0] + answer.slice(2)] : [];
    const values = [...new Set([...middle, ...draft.value.words.map((item) => item[field]), ...support])]
      .filter((item) => item !== answer).slice(0, 3);
    const seed = Number.parseInt(draft.value.sessionId.slice(0, 8), 16);
    values.splice((seed + (currentStep.value?.word ?? 0) * 3) % (values.length + 1), 0, answer);
    return values;
  });
  const cloze = computed(() => {
    const item = word.value;
    if (!item?.example || !item.spelling || !draft.value || exercise.value !== 'write') return '';
    if (item.queueKind === 'review' && !currentStep.value?.retry) return '';
    const head = item.spelling.split('/')[0].trim();
    const escaped = head.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const sentence = item.example.replace(new RegExp('\\b' + escaped + '\\w*\\b', 'gi'), '______');
    return sentence !== item.example ? sentence : '';
  });
  const expression = computed(() => (draft.value?.grade ?? 0) >= 5 && draft.value?.picked ? expressions[word.value?.spelling.toLowerCase() || ''] : undefined);
  const spellingHint = computed(() => draft.value && draft.value.grade <= 2 && exercise.value === 'spell' ? word.value?.spelling.slice(0, 1) : '');
  const wrongHint = computed(() => {
    if (!draft.value?.picked || draft.value.correct || !expected.value) return '';
    if (exercise.value !== 'write' && exercise.value !== 'spell') return '你选了「' + draft.value.picked + '」，这个词的意思是「' + expected.value + '」。';
    const typedWord = draft.value.picked.toLowerCase();
    const correctWord = expected.value.toLowerCase();
    const offset = [...correctWord].findIndex((letter, position) => letter !== typedWord[position]);
    if (offset >= 0) return '对照第 ' + (offset + 1) + ' 个字母，应该写「' + correctWord[offset] + '」。';
    return '拼写末尾有多余的字母，再读一遍正确拼写。';
  });

  function persist() {
    if (!draft.value) return;
    draft.value.typed = typed.value;
    storageFailed.value = !writePractice(track, draft.value);
  }

  async function load(next: PracticeRequest) {
    request = next;
    track = [request.mode, request.unitId || '', request.focus || '', request.wordIds?.join(',') || ''].join('|');
    loading.value = true; error.value = '';
    try {
      const saved = readPractice(track);
      if (saved) {
        draft.value = saved;
        typed.value = saved.typed || '';
        title.value = saved.title;
        return;
      }
      const packet = await startPractice(request);
      if (!active) return;
      rememberPracticeChild(packet.childId);
      title.value = packet.title;
      if (!packet.words.length) return;
      draft.value = { ...packet, cursor: 0, steps: packet.words.map((_, word) => ({ word, retry: false })), answers: [], picked: '', correct: false, typed: '', writtenAt: Date.now() };
      persist();
    } catch (e) { error.value = errorMessage(e); }
    finally { loading.value = false; }
  }

  function choose(value: string) {
    const state = draft.value, step = currentStep.value, item = word.value;
    const answer = value.trim();
    if (!state || !step || !item || state.picked || !answer || !expected.value) return;
    const correct = exercise.value === 'spell' || exercise.value === 'write'
      ? matchesSpelling(answer, expected.value)
      : answer === expected.value.trim();
    state.picked = answer;
    state.correct = correct;
    if (!step.retry) {
      state.answers[step.word] = { wordId: item.id, answer };
      if (!correct) state.steps.splice(Math.min(state.cursor + 3, state.steps.length), 0, { word: step.word, retry: true });
    }
    persist();
  }

  async function finish() {
    const state = draft.value;
    if (!state || saving.value || state.answers.length !== state.words.length) return;
    saving.value = true; error.value = ''; saveFailed.value = false;
    try {
      const result = await submitSession(state.sessionId, state.answers);
      forgetPractice(track, state.childId);
      const wrong = state.words.flatMap((word, index) => {
        const given = state.answers[index]?.answer;
        const correct = ['spell', 'write'].includes(word.exercise) ? !!given && matchesSpelling(given, word.spelling) : word.meaning.trim() === given;
        return given && !correct ? [{ word, userAnswer: given }] : [];
      });
      if (active) onResult(result, wrong);
    } catch (e) {
      saveFailed.value = true; error.value = errorMessage(e);
    } finally { saving.value = false; }
  }

  function next() {
    const state = draft.value;
    if (!state?.picked || saving.value) return;
    if (state.cursor + 1 === state.steps.length) { void finish(); return; }
    stopWordAudio();
    state.cursor++;
    state.picked = ''; state.correct = false;
    typed.value = ''; listeningFallback.value = false;
    persist();
  }

  function replay() {
    if (!word.value) return;
    playWordAudio(word.value, () => { if (exercise.value === 'listen' && !draft.value?.picked) listeningFallback.value = true; });
  }

  function useReading() { if (exercise.value === 'listen' && !draft.value?.picked) { stopWordAudio(); listeningFallback.value = true; } }

  function picture(choice: string) {
    return (draft.value?.grade ?? 9) <= 2 && ['read', 'listen'].includes(exercise.value) ? pictures[choice] : undefined;
  }

  function dispose() { active = false; stopWordAudio(); }

  return { draft, typed, error, loading, saving, saveFailed, storageFailed, word, currentStep, exercise, prompt, expected, options, cloze, spellingHint, expression, wrongHint, title, load, reload: () => load(request), choose, next, replay, useReading, picture, persist, dispose };
}
