import type { Word } from '../contracts/api';

type ChoiceWord = Pick<Word, 'spelling' | 'meaning'>;
const support: ChoiceWord[] = [
  ['book', '书'], ['apple', '苹果'], ['school', '学校'], ['pencil', '铅笔'],
  ['bird', '鸟'], ['water', '水'], ['milk', '牛奶'], ['dog', '狗'],
  ['sun', '太阳'], ['cat', '猫'], ['fish', '鱼'], ['egg', '鸡蛋'],
].map(([spelling, meaning]) => ({ spelling, meaning }));

const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, '');
const senses = (meaning: string) => meaning.split(/[；;、，,/｜|]+/).map(part => {
  const normalized = normalize(part).replace(/[。！!]+$/, '');
  return ['你好', '您好', '嗨', '哈喽', '喂'].includes(normalized) ? '你好' : normalized;
}).filter(Boolean);
const spellings = (word: string) => word.split('/').map(normalize).filter(Boolean);

// Stable across refresh and devices. A different seed per word avoids a fixed
// answer position for each question type, even for non-hex session IDs.
function rank(key: string) {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  return (hash ^ (hash >>> 13)) >>> 0;
}

export function practiceChoices(sessionId: string, words: readonly ChoiceWord[], index: number,
  field: 'spelling' | 'meaning', retry: boolean, picked = '') {
  const target = words[index];
  if (!target) return [];
  const answer = target[field];
  const key = sessionId + ':' + index + ':' + target.spelling;
  const usedEnglish = new Set(spellings(target.spelling));
  const usedChinese = new Set(senses(target.meaning));
  const alternatives: string[] = [];
  // Prefer the learner's current vocabulary. Never synthesize misspellings or
  // teach that another translation of the same sense must be wrong.
  for (const pool of [words, support]) {
    if (alternatives.length === 3) break;
    const shuffled = pool.map(item => ({ item, order: rank(key + ':' + item.spelling) }))
      .sort((a, b) => a.order - b.order);
    for (const { item } of shuffled) {
      const names = spellings(item.spelling);
      const meanings = senses(item.meaning);
      if (!names.length || !meanings.length || names.some(v => usedEnglish.has(v)) ||
        meanings.some(v => usedChinese.has(v))) continue;
      alternatives.push(item[field]);
      names.forEach(v => usedEnglish.add(v));
      meanings.forEach(v => usedChinese.add(v));
      if (alternatives.length === 3) break;
    }
  }
  // Keep a previously picked distractor visible on an older saved feedback page.
  if (picked && picked !== answer && !alternatives.includes(picked)) {
    alternatives[Math.max(0, alternatives.length - 1)] = picked;
  }
  const shift = retry && alternatives.length ? 1 + rank(key + ':retry') % alternatives.length : 0;
  const slot = (rank(key) + shift) % (alternatives.length + 1);
  alternatives.splice(slot, 0, answer);
  return alternatives;
}
