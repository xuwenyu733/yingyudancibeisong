// Feedback comes after judging. Only diagnose a single edit when the rest
// matches. Never try to re-grade a choice, supply a test answer early or
// infer a child's intent from an unrelated string.
// Only after an answer, pair a familiar meaning with each confusing form.
// No inference from an unknown or partly typed word.
const listeningPairs = [
  ['hear', '听见', 'here', '这里'], ['their', '他们的', 'there', '那里'],
  ['buy', '买', 'bye', '再见'], ['right', '正确的、右边', 'write', '写'],
  ['sea', '大海', 'see', '看见'], ['pear', '梨', 'pair', '一对'],
  ['sun', '太阳', 'son', '儿子'], ['week', '星期', 'weak', '虚弱的'],
  ['meat', '肉', 'meet', '见面'], ['mail', '邮件', 'male', '男性的'],
  ['flower', '花', 'flour', '面粉'], ['where', '哪里', 'wear', '穿戴'],
  ['no', '不', 'know', '知道'], ['two', '二', 'too', '也、太'],
  ['road', '路', 'rode', '骑过'], ['piece', '一块', 'peace', '和平'],
  ['weather', '天气', 'whether', '是否'], ['affect', '影响（动词）', 'effect', '影响、效果（名词）'],
] as const;

export function listeningDifference(answer: string, expected: string) {
  const a = answer.trim().toLowerCase(), b = expected.trim().toLowerCase();
  for (const [left, one, right, two] of listeningPairs) {
    if ((a === left && b === right) || (b === left && a === right)) {
      return a + ' 是“' + (a === left ? one : two) + '”，这里要写 ' + b + '，意思是“' + (a === left ? two : one) + '”。';
    }
  }
  return '';
}

function printed(value: string) {
  return value.normalize('NFKC').replace(/[’‘ʼ]/g, "'").replace(/[‐‑‒–—−]/g, '-')
    .replace(/\./g, '').replace(/\s+/g, ' ').trim();
}

function firstDifference<T>(actual: T[] | string, target: T[] | string) {
  let i = 0;
  while (i < actual.length && i < target.length && actual[i] === target[i]) i++;
  return i;
}

function letterTip(actual: string, target: string, specificOnly: boolean) {
  if (!/^[a-z]+$/.test(actual) || !/^[a-z]+$/.test(target)) return '';
  const i = firstDifference(actual, target);
  const place = '第 ' + (i + 1) + ' 个字母';
  if (target.length === actual.length + 1 && actual.slice(i) === target.slice(i + 1)) {
    return place + '漏了「' + target[i] + '」，补上再读一遍。';
  }
  if (actual.length === target.length + 1 && actual.slice(i + 1) === target.slice(i)) {
    return place + '「' + actual[i] + '」多写了，去掉它再读一遍。';
  }
  if (actual.length === target.length && i + 1 < target.length &&
      actual[i] === target[i + 1] && actual[i + 1] === target[i] && actual.slice(i + 2) === target.slice(i + 2)) {
    return '「' + actual.slice(i, i + 2) + '」顺序反了，换成「' + target.slice(i, i + 2) + '」。';
  }
  if (i >= target.length) return '末尾多写了「' + actual.slice(i) + '」，试着去掉它。';
  if (i >= actual.length) return '还差词尾「' + target.slice(i) + '」，读一遍再补上。';
  if (actual.length === target.length && actual.slice(i + 1) === target.slice(i + 1)) {
    return place + '写成了「' + actual[i] + '」，换成「' + target[i] + '」。';
  }
  return specificOnly ? '' : '有多处字母不同。先把「'+target+'」分段读一遍，再逐段和你的答案对照。';
}

function phraseTip(actual: string, target: string, shown: string) {
  const tried = actual.split(' '), words = target.split(' '), forms = shown.split(' ');
  const i = firstDifference(tried, words);
  const place = '第 ' + (i + 1) + ' 个词';
  const sameAfter = (a: number, b: number) => tried.slice(i + a).join(' ') === words.slice(i + b).join(' ');
  if (tried.length + 1 === words.length && sameAfter(0, 1)) return place + '漏了「' + forms[i] + '」。';
  if (tried.length === words.length + 1 && sameAfter(1, 0)) return place + '「' + tried[i] + '」多写了。';
  if (tried.length !== words.length) return '';
  if (i + 1 < words.length && words[i] === tried[i + 1] && words[i + 1] === tried[i] && sameAfter(2, 2)) {
    return '第 ' + (i + 1) + '、' + (i + 2) + ' 个词顺序反了，换成「' + forms.slice(i, i + 2).join(' ') + '」。';
  }
  if (!sameAfter(1, 1)) return '';
  const tip = letterTip(tried[i], words[i], true);
  return tip ? place + '「' + forms[i] + '」里，' + tip : '';
}

export function spellingFeedback(answer: string, expected: string, specificOnly = false, checkCase = false) {
  const typed = printed(answer), target = printed(expected);
  if (checkCase && typed && typed !== target &&
      typed.replace(/\s/g, '').toLowerCase() === target.replace(/\s/g, '').toLowerCase() &&
      (typed.replace(/\s/g, '') !== target.replace(/\s/g, ''))) {
    const pair: Record<string, string> = {
      who:'WHO 是世界卫生组织，who 是“谁”', us:'US 表示美国，us 表示“我们”',
      it:'IT 表示信息技术，it 表示“它”', china:'China 是中国，china 是瓷器',
      polish:'Polish 表示波兰的或波兰语，polish 表示磨光或润色', may:'May 是五月，may 表示可能或可以',
    };
    const hint = pair[target.toLowerCase()] || (target === 'I' ? '表示“我”时，I 总要大写' : '注意英文的大小写');
    return hint + '。这里写「' + expected + '」。';
  }
  if (/[a-z]\.+[a-z]/i.test(answer.normalize('NFKC')) && !/[.…]/.test(expected) &&
    !/^[A-Z]{2,}$/.test(expected) && printed(answer).toLowerCase() === printed(expected).toLowerCase()) {
    return '单词中间不用加点，写成「' + expected + '」。';
  }
  const actual = printed(answer).toLowerCase();
  const forms = expected.split('/').map(printed).filter(Boolean);
  if (!actual || !forms.length || forms.some(form => form.toLowerCase() === actual)) return '';
  const contrast = listeningDifference(answer, expected);
  if (contrast) return contrast;
  const fallback = specificOnly ? '' : '再对照一下正确拼写，注意字母和符号。';
  if (!/^[a-z0-9 '-]+$/.test(actual) || actual.length > 100) return fallback;
  for (const shown of forms) {
    const target = shown.toLowerCase();
    if (actual.replace(/ /g, '') === target.replace(/ /g, '')) {
      return target.includes(' ') ? '注意分词，正确写法是「' + shown + '」。' : '「' + shown + '」要连起来写。';
    }
    if (actual.replace(/['-]/g, '') === target.replace(/['-]/g, '')) {
      return '看清撇号和连字符，正确写法是「' + shown + '」。';
    }
    const tip = target.includes(' ') ? phraseTip(actual, target, shown) : letterTip(actual, target, true);
    if (tip) return tip;
  }
  return specificOnly ? '' : letterTip(actual, forms[0].toLowerCase(), false) || fallback;
}
