import type { Word } from '../contracts/api';

type ChoiceWord = Pick<Word, 'spelling' | 'meaning' | 'unitId'>;
const support: ChoiceWord[] = [
  ['book', '书'], ['apple', '苹果'], ['school', '学校'], ['pencil', '铅笔'],
  ['bird', '鸟'], ['water', '水'], ['milk', '牛奶'], ['dog', '狗'],
  ['sun', '太阳'], ['cat', '猫'], ['fish', '鱼'], ['egg', '鸡蛋'],
].map(([spelling, meaning]) => ({ spelling, meaning }));

const seniorSupport: ChoiceWord[] = [
  ['reply', '回答'], ['suggest', '建议'], ['decide', '决定'], ['accept', '接受'],
  ['instead', '代替'], ['describe', '描述'], ['prepare', '准备'], ['include', '包括'],
  ['certain', '确定的'], ['successful', '成功的'], ['information', '信息'], ['habit', '习惯'],
  ['in fact', '事实上'], ['after all', '毕竟'], ['at least', '至少'], ['in time', '及时'],
].map(([spelling, meaning]) => ({ spelling, meaning }));

// Explanatory text is useful on the card, but cannot make two equivalent
// choices different. Keep senses such as “你好（问候）” and “嗨（打招呼）” apart.
const synonyms = [
  ['你好', '您好', '嗨', '哈喽', '喂', '嘿'], ['再见', '拜拜', '再会'], ['谢谢', '感谢', '多谢'],
  ['好', '好的', '行', '可以'], ['爸爸','父亲'], ['妈妈','母亲'], ['祖父','爷爷'], ['祖母','奶奶'],
  ['书', '书籍', '书本'], ['书包','背包'], ['美丽的', '漂亮的'], ['高兴的', '快乐的', '开心的'],
  ['喜欢', '喜爱'], ['大', '大的', '巨大的'], ['小', '小的'], ['开始', '着手'], ['完成', '结束'],
  ['捡起', '拾起'], ['好的天气', '晴朗的'], ['红','红色','红色的'], ['蓝','蓝色','蓝色的'],
  ['黄色', '黄色的', '黄'], ['绿色','绿色的','绿'], ['白色','白色的','白'], ['黑色','黑色的','黑'],
  ['千米', '公里'], ['自行车', '单车'], ['电影', '影片'], ['例如','比如'], ['因为','由于'],
];
const equivalents = new Map(synonyms.flatMap(group => group.map(token => [token, group[0]] as const)));
const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
const cleanMeaning = (value: string) => value.replace(/[（(][^）)]*[）)]/g, '').trim() || value;
const senses = (meaning: string) => cleanMeaning(meaning).split(/[；;、，,/｜|]+/).map(part => {
  const normalized = normalize(part).replace(/[。！!]+$/, '');
  return equivalents.get(normalized) ?? normalized;
}).filter(Boolean);
// English recordings alone cannot distinguish these textbook targets.
// Some accents merge additional pairs. Excluding an alternative is safer
// than ever marking two identical sounds as "right" and "wrong".
const soundGroups = [
  'hi high', 'bye buy by', 'i eye', 'an anne ann', 'four for', 'eight ate', 'there their they\'re',
  'red read reed', 'pear pair', 'no know', 'where wear ware', 'to too two', 'merry mary marry',
  'here hear', 'aunt ant', 'sun son', 'sea see', 'right write', 'dear deer', 'week weak',
  'finish finnish', 'way weigh', 'wait weight', 'ferry fairy', 'gym jim', 'rode road', 'would wood',
  'kilogramme kg kilogram', 'thai tie', 'mat matt', 'sight site', 'through threw', 'piece peace',
  'purr per', 'bored board', 'role roll', 'honour honor', 'apologize apologise', 'steal steel',
  'whole hole', 'license licence', 'one won', 'meat meet', 'night knight', 'blue blew',
  'flower flour', 'new knew', 'mail male', 'die dye', 'hour our', 'past passed', 'break brake',
  'great grate', 'plain plane', 'sail sale', 'tale tail', 'cell sell', 'allowed aloud', 'weather whether',
  'whose who\'s', 'be bee', 'bare bear', 'which witch', 'principal principle', 'waste waist',
  'made maid', 'fair fare', 'fourth forth', 'rain reign rein', 'your you\'re', 'stair stare',
  'band banned', 'rose rows', 'guest guessed', 'knot not', 'scene seen', 'its it\'s', 'sign sine',
  'shoe shoo', 'some sum', 'so sew', 'beach beech', 'taught taut', 'tied tide', 'pause paws',
  'cereal serial', 'sense cents', 'doctor dr', 'gentleman gentlemen', 'centre center',
  'practise practice', 'dialog dialogue', 'kilometre kilometer km',
];
const sounds = new Map(soundGroups.flatMap(group => group.split(' ').map(s => [s, group] as const)));
export function needsSoundCue(word: Pick<Word, 'spelling' | 'meaning'>) {
  return !!word.spelling && sounds.has(word.spelling.trim().toLowerCase()) &&
    !!word.meaning && !/[a-z]/i.test(word.meaning);
}
export function soundContrast(input: string, answer: string) {
  const other = input.trim().toLowerCase(), target = answer.trim().toLowerCase();
  const group = sounds.get(target);
  if (group && other !== target && sounds.get(other) === group) {
    return '这两个词听起来很像。对照词义，这里要写「' + answer + '」。';
  }
  return '';
}
function spellings(word: string) {
  const names = word.split('/').map(s => normalize(s).replace(/\.{3}/g, '')).filter(Boolean);
  const groups = names.flatMap(name => sounds.has(name) ? ['sound:' + sounds.get(name)] : []);
  return names.concat(groups);
}

// Stable across refresh and devices. A different seed per word avoids a fixed
// answer position for each question type, even for non-hex session IDs.
function rank(key: string) {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  return (hash ^ (hash >>> 13)) >>> 0;
}

export function practiceChoices(sessionId: string, words: readonly ChoiceWord[], index: number,
  field: 'spelling' | 'meaning', retry: boolean, picked = '', pool: readonly ChoiceWord[] = [], grade = 1) {
  const target = words[index];
  if (!target) return [];
  const answer = target[field];
  const key = sessionId + ':' + index + ':' + target.spelling;
  const usedEnglish = new Set(spellings(target.spelling));
  const usedChinese = new Set(senses(target.meaning));
  const alternatives: string[] = [];
  // Prefer the learner's current vocabulary. Never synthesize misspellings or
  // teach that another translation of the same sense must be wrong.
  const nearby = pool.filter(candidate => candidate.unitId === target.unitId);
  const kinds = [words, nearby, ...(grade >= 6 ? [seniorSupport] : []), support];
  for (const candidates of kinds) {
    if (alternatives.length === 3) break;
    const shuffled = candidates.map(item => {
      const phrase = Number(item.spelling.includes(' ') !== target.spelling.includes(' '));
      const length = Math.min(Math.abs(item[field].length - answer.length), 8);
      return { item, order: phrase * 2 + length / 8 + rank(key + ':' + item.spelling) / 0x100000000 };
    }).sort((a, b) => a.order - b.order);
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
