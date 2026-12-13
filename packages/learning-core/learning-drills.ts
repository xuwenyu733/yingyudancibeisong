import type { PracticeExercise, PracticeFocus } from '../contracts/api';
import type { PracticeDraft } from './practice-storage';

const formats: readonly PracticeFocus[] = ['today','recall','recall30','mistakes','learned','dictation','tiles','unitTest','units'];
export function practiceFocus(value: unknown): PracticeFocus | undefined {
  return formats.find(item => item === value);
}

export function practiceGroup(value: unknown): number | undefined {
  const index = Number(value);
  return Number.isInteger(index) && index > 0 && index <= 9999 ? index : undefined;
}

// Normalize input-method punctuation and common UK/US variants. Keep apostrophes
// and hyphens meaningful (it's ≠ its). In a phrase, … is a slot, not a letter.
const variant: Readonly<Record<string, string>> = {
  colour: 'color', favourite: 'favorite', neighbour: 'neighbor', neighbourhood: 'neighborhood',
  centre: 'center', theatre: 'theater', metre: 'meter', kilometre: 'kilometer', litre: 'liter',
  practise: 'practice', travelling: 'traveling', travelled: 'traveled', traveller: 'traveler',
  organisation: 'organization', organise: 'organize', realise: 'realize', humour: 'humor',
  behaviour: 'behavior', honour: 'honor', labour: 'labor', programme: 'program', maths: 'math',
  grey: 'gray', mum: 'mom', apologise: 'apologize', dialogue: 'dialog',
  licence: 'license', kilogramme: 'kilogram',
};
export function normalizeSpelling(value: string) {
  return value.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘ʼ]/g, "'").replace(/[‐‑‒–—−]/g, '-').replace(/\./g, '')
    .replace(/[a-z]+/g, word => Object.prototype.hasOwnProperty.call(variant, word) ? variant[word] : word)
    .replace(/\s+/g, ' ').trim();
}
export function matchesPracticeSpelling(value: string, expected: string, meaning = '') {
  // 'practice' is also a US verb. 'practise' is never the noun.
  if (expected.toLowerCase() === 'practice' && meaning.includes('名词') &&
    /^practise$/i.test(value.normalize('NFKC').trim())) return false;
  const input = normalizeSpelling(value);
  if (!input || !/[a-z0-9]/.test(input)) return false;
  return expected.split('/').some(form => input === normalizeSpelling(form)) ||
    (expected.includes('/') && input === normalizeSpelling(expected));
}

function spellingTemplate(spelling: string) {
  return spelling.split('/')[0].trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// The palette only contains letters and digits. Restore fixed spaces,
// apostrophes and punctuation for display, persistence and server grading.
export function formatTileAnswer(spelling: string, typed: string) {
  const template = spellingTemplate(spelling);
  const letters = spellingTemplate(typed).replace(/[^a-z0-9]/g, '');
  if (!letters) return '';
  let result = '', index = 0, punctuation = '';
  for (const symbol of template) {
    if (!/[a-z0-9]/.test(symbol)) { punctuation += symbol; continue; }
    if (index >= letters.length) return result;
    result += punctuation + letters[index++];
    punctuation = '';
  }
  return result + punctuation + letters.slice(index);
}

// A deterministic scramble is stable when the device restores the current question.
// Track each copy of a repeated letter separately (e.g. both e's in "seed").
export function letterBank(spelling: string, seed: string, typed: string) {
  const target = spellingTemplate(spelling).replace(/[^a-z0-9]/g, '');
  const pool = [...target];
  let v = 2166136261;
  for (const c of seed) v = Math.imul(v ^ c.charCodeAt(0), 16777619);
  for (let i = pool.length - 1; i > 0; i--) {
    v = (Math.imul(v, 1664525) + 1013904223) >>> 0;
    const j = v % (i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  if (pool.join('') === target && new Set(pool).size > 1) pool.push(pool.shift()!);
  const used = new Map<string, number>();
  for (const c of typed) used.set(c, (used.get(c) ?? 0) + 1);
  return pool.map((letter, id) => {
    const n = used.get(letter) ?? 0;
    if (n) used.set(letter, n - 1);
    return { letter, id, used: n > 0 };
  });
}

// Rebuild the prompt from the persisted step. A missed sound-to-meaning
// question should not simply show the same four choices again.
function nextPrompt(state: PracticeDraft): PracticeExercise {
  const step = state.steps[state.cursor];
  const word = state.words[step.word];
  const format = step.exercise ?? word.exercise;
  const junior = state.grade <= 2;
  if (word.exercise === 'dictation' || word.exercise === 'tiles') {
    return state.readingFallbackNow || format === 'write' ? 'write' : word.exercise;
  }
  // Preserve an opportunity to repair a typed error (e.g. waetr → water).
  // Show a scaffold for a blank or a second miss, not immediately on a typo.
  if (format === 'write' || format === 'context') return !step.retry && state.picked !== '—' ? 'write' : 'spell';
  if (format === 'spell') return 'write';
  return junior && !step.retry ? 'spell' : 'write';
}

// The first response alone is submitted. Local rechecks never inflate points,
// daily word counts or formal test scores. Leave two other questions in between
// when possible, and let a difficult word rest after four extra appearances.
export function scheduleRecheck(state: PracticeDraft, correct: boolean, helped: boolean) {
  const step = state.steps[state.cursor];
  if (!step || state.unitTest || state.assessmentDays) return;
  const old = state.words[step.word].queueKind === 'review';
  const need = old ? 2 : 1;
  const round = step.round ?? (step.retry ? 1 : 0);
  const streak = correct && !helped ? (step.streak ?? 0) + 1 : 0;
  if ((!step.retry && correct && !helped) || streak >= need || round >= 4) return;
  // A silent device shouldn't leave a child repeating the same audio fallback.
  if (step.retry && correct && helped) return;
  state.steps.splice(Math.min(state.cursor + 3, state.steps.length), 0, {
    word: step.word, retry: true, round: round + 1, streak, exercise: nextPrompt(state),
  });
}
