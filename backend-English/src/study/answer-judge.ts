/** 从「英语听力」移植的默写判分（精简版） */

export function splitCoreSenses(definitionZh: string): string[] {
  return definitionZh
    .split(/[；;、，,/｜|]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => s.replace(/^[nvadjprepconjint]+[.\s]*/i, "").trim())
    .filter(Boolean);
}

function normalizeZh(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[的地得了着过]/g, "");
}

export function wordHead(word: string): string {
  return word.split("/")[0]?.trim() || word;
}

/** 英译汉：答对任意核心释义即通过 */
export function judgeEnToZh(userInput: string, definitionZh: string): boolean {
  const answer = normalizeZh(userInput);
  if (!answer) return false;
  const senses = splitCoreSenses(definitionZh).map(normalizeZh);
  if (senses.some((s) => s === answer || s.includes(answer) || answer.includes(s))) {
    return true;
  }
  const full = normalizeZh(definitionZh);
  return full.includes(answer) && answer.length >= 2;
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

export function judgeZhToEn(userInput: string, word: string, alsoAccept: string[] = [], meaning = '', allowPronouns = false, checkCase = true, contextPrompt?: string): boolean {
  return [word, ...alsoAccept].some(candidate => matchesPracticeSpelling(userInput, candidate, meaning, allowPronouns, checkCase, contextPrompt));
}
