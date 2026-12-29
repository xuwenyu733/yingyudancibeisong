// This is a comparison of printed forms after the main answer. These are
// letter sequences, not a pronunciation guide, syllables or inferred roots.
type Word = { spelling: string; meaning: string };
type Recall = {
  kind: string;
  before: string;
  missing: string;
  after: string;
  tip: string;
  options: string[];
};

// Each row is a set of short fragments that can be compared in isolation.
// Keep the longer endings ahead of shorter, overlapping patterns.
const longEndings = [
  ['tion', 'sion', 'cian'], ['able', 'ible'], ['ment', 'ness', 'ship'],
  ['ture', 'sure'], ['ious', 'ous'], ['ful', 'less'], ['ing', 'ion'], ['ied', 'ies'],
];
const vowels = [
  ['ea', 'ae', 'ee'], ['ie', 'ei'], ['ai', 'ia'], ['ou', 'uo'],
  ['oa', 'ao'], ['oi', 'io'], ['ue', 'eu', 'ui'], ['au', 'ua'],
];
const groups = [
  ['eigh', 'igh'], ['tch', 'ch'], ['dge', 'ge'],
  ['sh', 'th'], ['wh', 'ph'], ['qu', 'cu'],
  ['ay', 'ai'], ['oy', 'oi'], ['ow', 'ou'], ['aw', 'au'], ['ew', 'ue'],
  ['ir', 'ur', 'er'], ['ar', 'or'], ['ng', 'nk'],
];
const shortEndings = [
  ['er', 'or', 'ar'], ['al', 'el', 'le'], ['ry', 'ly', 'ty'], ['ed', 'en', 'et'],
  ['ce', 'se'], ['ve', 'fe'], ['ke', 'ck'], ['ic', 'ik'],
];
const patterns: [string, string[][], boolean][] = [
  ['词尾字母', longEndings, true],
  ['元音字母组合', vowels, false],
  ['词尾字母', shortEndings, true],
  ['字母组合', groups, false],
];

/** Keep the same order on rerender, varying the answer position across cards. */
function choices(spelling: string, fragments: string[]) {
  let slot = 0;
  for (const c of spelling) slot = (slot * 31 + c.charCodeAt(0)) >>> 0;
  slot %= fragments.length;
  return [...fragments.slice(slot), ...fragments.slice(0, slot)];
}

export function spellingRecall(word: Word): Recall | null {
  const s = word?.spelling;
  // A one-letter card would reveal the whole answer. Leave initialisms with
  // periods, sentence templates and unfamiliar punctuation exactly as printed.
  if (typeof s !== 'string' || typeof word.meaning !== 'string' || !word.meaning.trim() ||
      s.length < 2 || s.length > 48 || !/^[A-Za-z]+(?:[ '-][A-Za-z]+)*$/.test(s)) return null;

  function card(kind: string, at: number, length: number, options: string[], tip: string): Recall {
    return {
      kind, before: s.slice(0, at), missing: s.slice(at, at + length), after: s.slice(at + length),
      tip, options: choices(s, options),
    };
  }

  // Prefer the distinctive mark in e.g. "Mother's Day" and "ping-pong bat".
  const mark = s.includes("'") ? "'" : s.includes('-') ? '-' : ' ';
  const gap = s.indexOf(mark);
  if (gap >= 0) {
    const kind = mark === ' ' ? '词间空格' : mark === '-' ? '连字符' : '撇号';
    const token = s.slice(s.lastIndexOf(' ', gap) + 1).split(' ')[0];
    const tip = mark === ' '
      ? '「' + s.slice(0, gap) + '」和「' + s.slice(gap + 1).split(' ')[0] + '」之间留一个空格。'
      : '「' + token + '」中，' + s[gap - 1] + ' 和 ' + s[gap + 1] + ' 之间有一个' + kind + '。';
    return card(kind, gap, 1, [' ', '-', "'"], tip);
  }

  // Both internet and Internet occur with the same sense in the books.
  // Do not make the preferred capitalization the test for this card.
  if (/[A-Z]/.test(s) && s !== 'Internet') {
    const allCaps = /^[A-Z]+$/.test(s);
    const at = allCaps ? s.length - 1 : s.slice(1).search(/[A-Z]/) + 1;
    const tip = allCaps ? s + ' 的字母都大写，最后一个是 ' + s[at] + '。'
      : '这张词卡上的 ' + s + '，第 ' + (at + 1) + ' 个字母是大写 ' + s[at] + '。';
    return card('大小写', at, 1, [s[at], s[at].toLowerCase()], tip);
  }
  if (s.length === 2) {
    return card('字母顺序', 1, 1, s[0] === s[1] ? [s[1], s[1] === 'm' ? 'n' : 'm'] : [s[0], s[1]],
      s + ' 的第一个字母是 ' + s[0] + '，第二个是 ' + s[1] + '。');
  }

  const double = /([a-z])\1/.exec(s);
  // In longer -ness and -less endings compare the full ending, not just ss.
  if (double && !(double[0] === 'ss' && /..[nl]ess$/.test(s))) {
    return card('双写字母', double.index, 2, [double[1], double[0]],
      s + ' 里，第 ' + (double.index + 1) + ' 和第 ' + (double.index + 2) + ' 个字母都是 ' + double[1] + '。');
  }

  for (const [kind, pool, ending] of patterns) {
    for (const options of pool) {
      const fragment = options.find(part => part.length < s.length &&
        (ending ? s.length >= part.length + 2 && s.endsWith(part) : s.includes(part)));
      if (!fragment) continue;
      const at = ending ? s.length - fragment.length : s.indexOf(fragment);
      const place = ending ? '最后 ' + fragment.length + ' 个字母' : '从第 ' + (at + 1) + ' 个字母起';
      // Both advice and advise have the gloss 建议. Given only that gloss
      // and "advi…", offering ce and se together would allow both words.
      const pieces = s === 'advice' || s === 'advise' ? [fragment, 'le', 've'] : options;
      return card(kind, at, fragment.length, pieces, s + ' ' + place + '，依次写 ' + fragment.split('').join('、') + '。');
    }
  }

  // Short words without clusters can still contrast a single letter.
  const middle = s.slice(1, -1).search(/[aeiou]/);
  const at = middle >= 0 ? middle + 1 : s.length - 1;
  const options = middle >= 0 ? [s[at], ...['a', 'e', 'i', 'o', 'u'].filter(c => c !== s[at]).slice(0, 2)]
    : [...new Set([s[at], s[at - 1], s[0]])];
  return card(middle >= 0 ? '元音字母' : '词尾字母', at, 1, options,
    s + ' 的第 ' + (at + 1) + ' 个字母是 ' + s[at] + '，紧跟在 ' + s[at - 1] + ' 后面。');
}
