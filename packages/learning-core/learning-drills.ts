import type { PracticeExercise, PracticeFocus } from '../contracts/api';
import type { PracticeDraft } from './practice-storage';

const formats: readonly PracticeFocus[] = ['today','recall','recall30','mistakes','learned','dictation','tiles','unitTest','unitExtra','units','rewrite','listenSkill','readSkill','buildSkill','writeSkill','useSkill'];
export function practiceFocus(value: unknown): PracticeFocus | undefined {
  return formats.find(item => item === value);
}

export function practiceGroup(value: unknown): number | undefined {
  const index = Number(value);
  return Number.isInteger(index) && index > 0 && index <= 9999 ? index : undefined;
}

// Preserve the teacher’s full text. The marked text is either an exact
// in-sentence phrase supplied with this example or a complete headword.
export function exampleSegments(example: string, spelling: string, phrase?: string) {
  const target = phrase && example.includes(phrase) ? phrase : spelling.split('/')[0].trim();
  if (!target) return [{ text: example, mark: false }];
  const pattern = target.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
  const parts = example.split(new RegExp('(' + pattern + ')', 'gi'));
  // \b treats accented letters as punctuation and fails on abbreviations
  // ending with a dot. A literal split keeps the original case and spacing.
  const letter = /[a-z0-9_\u00c0-\u024f\u0300-\u036f]/i;
  let offset = 0;
  return parts.map((text, i) => {
    const start = offset;
    offset += text.length;
    const mark = i % 2 === 1 && !letter.test(example.charAt(start - 1)) && !letter.test(example.charAt(offset));
    return { text, mark };
  }).filter(part => part.text);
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
    .replace(/[’‘ʼ]/g, "'").replace(/[‐‑‒–—−]/g, '-').trim()
    .replace(/\.{3,}/g, ' ').replace(/\.$/, '')
    .replace(/[a-z]+/g, word => Object.prototype.hasOwnProperty.call(variant, word) ? variant[word] : word)
    .replace(/\s+/g, ' ').trim();
}
// Remove abbreviation dots only when the target is an initialism or
// a name with initials. A dot inside a normal word is a spelling error.
function spellingForm(value: string, expected: string) {
  const text = value.normalize('NFKC').trim();
  if (/^[A-Z]{2,}$/.test(expected.trim()) && /^(?:[a-z]\.\s*)+[a-z]\.?$/i.test(text)) {
    return normalizeSpelling(text.replace(/[.\s]/g, ''));
  }
  if (/^[a-z]\.\s*[a-z]\.\s+/i.test(expected.trim())) {
    return normalizeSpelling(text.replace(/^([a-z])\.?\s*([a-z])\.?\s+/i, '$1$2 '));
  }
  return normalizeSpelling(text);
}
// Only the marked, single pronoun slots in an idiom can vary. This does
// not turn "someone" as a vocabulary item into "me", or skip fixed words.
// Listening dictation, tiles and a cloze with a subject keep the exact form.
function matchesPhrase(input: string, target: string) {
  if (!target.includes(' ')) return false;
  const words = input.split(' '), pattern = target.split(' ');
  if (words.length !== pattern.length) return false;
  return pattern.every((slot, i) => {
    const token = words[i];
    if (slot === token) return true;
    if (slot === "one's" || slot === "someone's") return /^(my|your|his|her|its|our|their)$/.test(token);
    if (slot === 'someone') return /^(me|you|him|her|us|them)$/.test(token);
    if (slot === 'oneself') return /^(myself|yourself|himself|herself|itself|ourselves|yourselves|themselves)$/.test(token);
    return false;
  });
}
// Keep ordinary word practice forgiving, but protect case that changes
// meaning, common initialisms and capitalized names. Letter tiles never
// ask a child to enter case that the palette cannot express.
const casePairs = ['who', 'it', 'us', 'polish', 'china', 'may', 'miss', 'brown', 'green', 'candy', 'bill', 'rose'];
function caseForm(text: string) {
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[.\s]/g, '');
}
export function caseMismatch(answer: string, expected: string): boolean {
  const required = expected.trim();
  if (!casePairs.includes(required.toLowerCase()) &&
      (!/[A-Z]/.test(required) || /^(internet|how about|what about)$/i.test(required))) return false;
  const left = caseForm(answer), right = caseForm(required);
  if (left.toLowerCase() === right.toLowerCase()) return left !== right;
  // A spelling variant (Labour/Labor) must still have its initials.
  const tokens = answer.trim().split(/\s+/);
  return required.split(/\s+/).some((word, i) => /^[A-Z]/.test(word) && !/^[A-Z]/.test(tokens[i] || ''));
}
// An authored phrase may hide one ordinary word from the start of a
// printed sentence ("Fill ..."), not a proper name. Compare it to the
// matching lower-case dictionary token; keep the printed form for reading.
export function contextTarget(word: { spelling: string; contextPrompt?: string; contextAnswer?: string }) {
  const printed = word.contextAnswer;
  if (!printed) return word.spelling;
  const lower = printed.toLowerCase();
  if (/^[A-Z][a-z]+$/.test(printed) && /^[\s"'“‘(]*_____/.test(word.contextPrompt ?? '') &&
      word.spelling.split(/\s+/).includes(lower)) return lower;
  return printed;
}

export function matchesPracticeSpelling(value: string, expected: string, meaning = '', allowPronouns = false, checkCase = false, contextPrompt?: string) {
  // 'practice' is also a US verb. 'practise' is never the noun.
  const typed = value.normalize('NFKC').trim();
  if(/(?:\.{3,}|…)/.test(typed) && !/(?:\.{3,}|…)/.test(expected))return false;
  // Sentence-initial Who is a correct inflection of who. WHO is still
  // a different answer. Never apply this exception to a vocabulary card.
  const plain = contextPrompt && /^[\s"'“‘(]*_____/.test(contextPrompt) &&
    /^[a-z]/.test(expected) && /^[A-Z]/.test(typed)
    ? typed[0].toLowerCase() + typed.slice(1) : typed;
  if (expected.toLowerCase() === 'practice' && meaning.includes('名词') &&
    /^practise\.*$/i.test(plain)) return false;
  const input = normalizeSpelling(value);
  if (!input || !/[a-z0-9]/.test(input)) return false;
  return expected.split('/').some(form => {
    if (/(?:英式|美式|简写|完整拼写)/.test(meaning)) {
      // Only a prompt explicitly requesting a variant is variant-specific.
      const exact = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\.$/,'').replace(/\s+/g,' ');
      if (exact(plain) !== exact(form)) return false;
    }
    const target = spellingForm(form, form);
    const attempt = spellingForm(plain, form);
    return (!checkCase || !caseMismatch(plain, form)) &&
      (attempt === target || (allowPronouns && matchesPhrase(attempt, target)));
  }) || (expected.includes('/') && typed === expected.normalize('NFKC').trim());
}

function spellingTemplate(spelling: string) {
  return spelling.split('/')[0].trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// The palette only contains letters and digits. Restore fixed spaces,
// apostrophes and punctuation for display, persistence and server grading.
export function formatTileAnswer(spelling: string, typed: string) {
  const template = spelling.split('/')[0].trim().normalize('NFC');
  const letters = spellingTemplate(typed).replace(/[^a-z0-9]/g, '');
  if (!letters) return '';
  let result = '', index = 0, punctuation = '';
  for (const symbol of template) {
    const base=spellingTemplate(symbol);
    if (!/^[a-z0-9]$/.test(base)) { punctuation += symbol; continue; }
    if (index >= letters.length) return result;
    const letter=letters[index++];
    // A child cannot choose capitals or accents from the lower-case bank.
    // Restore only the printed form, never replace an incorrectly picked letter.
    result += punctuation + (base===letter ? symbol : /[A-Z]/.test(symbol) ? letter.toUpperCase() : letter);
    punctuation = '';
  }
  return result + punctuation + letters.slice(index);
}

// Only claim letter keys while focus is inside the tile panel. Use the
// same controls as touch input, preserving duplicate tiles and saved order.
export function installTileKeyboard(root:HTMLElement) {
  function onKey(event:KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.metaKey || event.ctrlKey ||
        !(event.target instanceof HTMLElement) || event.target.closest('input,textarea,[contenteditable="true"]'))return;
    const panel=event.target.closest<HTMLElement>('.tiles-box');
    if (!panel || !root.contains(panel))return;
    const answer=panel.querySelector<HTMLElement>('.tile-answer');
    const key=event.key;
    let button:HTMLElement|null|undefined;
    if (/^[a-z0-9]$/i.test(key)) {
      button=Array.from(panel.querySelectorAll<HTMLElement>('.tile-key')).find(node=>
        node.dataset.letter===key.toLowerCase() && !node.matches('[disabled],[aria-disabled="true"]'));
    } else if(key==='Backspace'){
      button=panel.querySelector<HTMLElement>('.tile-edit button, .tile-edit uni-button');
    } else if(key==='Enter' && answer===event.target){
      button=panel.parentElement?.querySelector<HTMLElement>('.write-box .btn');
    } else return;
    event.preventDefault();
    if(event.repeat || !button || button.matches('[disabled],[aria-disabled="true"]'))return;
    if(answer!==event.target) answer?.focus({preventScroll:true});
    button.click();
  }
  function onClick(event:MouseEvent){
    if(event.detail!==0 || !(event.target instanceof Element))return;
    const tile=event.target.closest<HTMLElement>('.tile-key,.tile-edit button,.tile-edit uni-button');
    // Keyboard activation disables the pressed tile. Keep subsequent Tab
    // presses inside this question rather than returning to the document.
    if(tile && document.activeElement===tile) {
      tile.closest('.tiles-box')?.querySelector<HTMLElement>('.tile-answer')?.focus({preventScroll:true});
    }
  }
  root.addEventListener('keydown',onKey,true);
  root.addEventListener('click',onClick,true);
  return ()=>{
    root.removeEventListener('keydown',onKey,true);
    root.removeEventListener('click',onClick,true);
  };
}

// A deterministic scramble is stable when the device restores the current question.
// Track each copy of a repeated letter separately (e.g. both e's in "seed").
export function letterBank(spelling: string, seed: string, typed: string, tileIds?: readonly number[]) {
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
  // Retain the physical key the child tapped (e.g. the second e in seed).
  // For drafts created before keys were saved, reconstruct from the text.
  const used = new Set<number>();
  for (let i = 0; i < typed.length; i++) {
    const picked = tileIds?.[i] ?? -1;
    const id = pool[picked] === typed[i] && !used.has(picked)
      ? picked : pool.findIndex((letter, index) => letter === typed[i] && !used.has(index));
    if (id >= 0) used.add(id);
  }
  return pool.map((letter, id) => ({ letter, id, used: used.has(id) }));
}

// A recheck is another chance at the same word. Counting it as another
// question would change the child's goal immediately after an error.
export function practiceProgress(state?: Pick<PracticeDraft, 'words' | 'steps' | 'cursor' | 'picked'> | null) {
  const total = state?.words.length ?? 0;
  const step = state?.steps[state.cursor];
  const before = state?.steps.slice(0, state.cursor).filter(entry => !entry.retry).length ?? 0;
  const completed = Math.min(total, before + (state?.picked && !step?.retry ? 1 : 0));
  const position = Math.min(total, before + (step?.retry ? 0 : 1));
  const label = (step?.retry ? '已答 ' : '第 ') + position + ' / ' + total + ' 题';
  const remaining=state?.steps.slice(state.cursor+(state.picked?1:0)).filter(item=>item.retry).length??0;
  const caption=completed===total&&remaining>0 ? '首答已完成 · 待加练 '+remaining+' 题' : label;
  return { label:caption, position, total, retry: !!step?.retry, percent: total ? Math.round(completed * 100 / total) : 0 };
}

// Rebuild the prompt from the persisted step. A missed sound-to-meaning
// question should not simply show the same four choices again.
function nextPrompt(state: PracticeDraft,correct:boolean): PracticeExercise {
  const step = state.steps[state.cursor];
  const word = state.words[step.word];
  const format = step.exercise ?? word.exercise;
  const junior = state.grade <= 2;
  if (word.exercise === 'dictation' || word.exercise === 'tiles') {
    if (state.readingFallbackNow) return 'write';
    if(step.retry&&state.picked==='—')return 'spell';
    if(step.retry&&(step.round??1)%2===1&&!correct)return format==='dictation'?'tiles':'write';
    return word.exercise;
  }
  // Preserve an opportunity to repair a typed error (e.g. waetr → water).
  // Show a scaffold for a blank or a second miss, not immediately on a typo.
  if (word.exercise==='context' && step.retry && format==='write' && correct)return 'context';
  if (format==='write'&&step.retry&&correct)return 'write';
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
  const format=step.exercise??state.words[step.word].exercise;
  const independent=['dictation','write','context'].includes(format);
  const streak = correct && !helped && independent ? (step.streak ?? 0) + 1 : 0;
  const contextPending=state.words[step.word].exercise==='context' && format!=='context';
  if ((!step.retry && correct && !helped) || (streak >= need&&!contextPending) || round >= 4) return;
  // A silent device shouldn't leave a child repeating the same audio fallback.
  if (step.retry && correct && helped && state.readingFallbackNow) return;
  // A guided first success is a bridge, not an independent correction.
  // A beginner can finish a new recognition card by recognising it on
  // retry. The recap still records a choice, never an independent repair.
  if(step.retry && correct && !helped && !old &&
      (format==='tiles'||(state.grade<=2&&format==='spell'&&
        !['context','write','dictation'].includes(state.words[step.word].exercise))))return;
  state.steps.splice(Math.min(state.cursor + 3, state.steps.length), 0, {
    word: step.word, retry: true, round: round + 1, streak, exercise: nextPrompt(state,correct),
  });
}
