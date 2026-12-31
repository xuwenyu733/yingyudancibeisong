import type { Word } from '../contracts/api';
import { normalizeSpelling } from './learning-drills.ts';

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
  // Conservative exclusions for alternatives only. These groups never
  // grant credit or replace a precise, authored meaning in another task.
  ['照看','照顾','照料'], ['注意','注意力','留心'], ['使失望','让失望'], ['匆忙','赶紧'],
  ['打开','开启'], ['关闭','关掉'], ['吃早饭','吃早餐'], ['很多','许多','大量'],
  ['大喊','喊叫'], ['奔跑','跑','跑步'], ['读','阅读'], ['说','说话'], ['听见','听到'],
  ['担心','担忧'], ['发现','发觉'], ['帮忙','帮助'], ['挑选','选择'], ['丢失','遗失'],
  ['要紧的','重要的'], ['迅速地','很快地'], ['有趣的','有意思的'], ['难过的','伤心的'],
  ['千米', '公里'], ['自行车', '单车'], ['电影', '影片'], ['例如','比如'], ['因为','由于'],
];
const equivalents = new Map(synonyms.flatMap(group => group.map(token => [token, group[0]] as const)));
const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
const cleanMeaning = (value: string) => value.replace(/[（(][^）)]*[）)]/g, '').trim() || value;
const senses = (meaning: string) => cleanMeaning(meaning).split(/[；;、，,/｜|]+/).map(part => {
  const normalized = normalize(part).replace(/\.{3,}/g, '').replace(/[。！!]+$/, '');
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
  'practise practice', 'dialog dialogue', 'kilometre kilometer km', 'affect effect',
];
const sounds = new Map(soundGroups.flatMap(group => group.split(' ').map(s => [s, group] as const)));
export function needsSoundCue(word: Pick<Word, 'spelling' | 'meaning'>) {
  const target = word.spelling?.trim().toLowerCase();
  return !!target && (sounds.has(target) || ['may','china','miss','bill','rose','green','brown','candy'].includes(target)) &&
    !!word.meaning && !/[a-z]/i.test(word.meaning);
}
export function dictationCue(word: Pick<Word, 'spelling' | 'meaning'>) {
  if (!needsSoundCue(word)) return '';
  if (word.spelling === 'affect' && word.meaning === '影响') return '影响（动词）';
  if (word.spelling === 'effect' && word.meaning === '影响；效果') return '影响、效果（名词）';
  return word.meaning;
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
  const names = word.split('/').map(s => normalizeSpelling(s).replace(/[.\s]/g, '')).filter(Boolean);
  const groups = names.flatMap(name => sounds.has(name) ? ['sound:' + sounds.get(name)] : []);
  return names.concat(groups);
}

// Use the same exclusions for quiz distractors and the matching game.
// A synonym, a second sense of the same spelling or an identical sound
// should not have to compete for the one correct button.
function choiceFilter() {
  const usedEnglish = new Set<string>(), usedChinese = new Set<string>();
  return (item: ChoiceWord) => {
    const names = spellings(item.spelling), meanings = senses(item.meaning);
    if (!names.length || !meanings.length || names.some(v => usedEnglish.has(v)) ||
        meanings.some(v => usedChinese.has(v))) return false;
    names.forEach(v => usedEnglish.add(v));
    meanings.forEach(v => usedChinese.add(v));
    return true;
  };
}

export function treasureRound<T extends ChoiceWord>(words: readonly T[]): T[] {
  // Try different starting words when one broad translation rules out
  // several other cards. The caller shuffles first to vary the examples.
  let best: T[] = [];
  for (let i = 0; i < words.length && best.length < 4; i++) {
    const take = choiceFilter(), round: T[] = [];
    for (let j = 0; j < words.length && round.length < 4; j++) {
      const word = words[(i + j) % words.length];
      if (word && take(word)) round.push(word);
    }
    if (round.length > best.length) best = round;
  }
  return best;
}

// Only explain an exact, unambiguous distractor. A saved draft may contain a
// former choice, so don't guess a translation from the child's free text.
export function choiceContrast(picked: string, field: 'spelling' | 'meaning',
  words: readonly ChoiceWord[], pool: readonly ChoiceWord[] = []) {
  const other = field === 'spelling' ? 'meaning' : 'spelling';
  for (const candidates of [[...words, ...pool], [...support, ...seniorSupport]]) {
    const names = new Set(candidates.filter(item => item[field] === picked).map(item => item[other]));
    if (names.size === 1) return [...names][0];
    if (names.size > 1) return;
  }
  return undefined;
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
  field: 'spelling' | 'meaning', retry: boolean, picked = '', pool: readonly ChoiceWord[] = [], grade = 1, round = 1) {
  const target = words[index];
  if (!target) return [];
  const answer = target[field];
  const key = sessionId + ':' + index + ':' + target.spelling;
  const take = choiceFilter();
  take(target);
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
      if (take(item)) alternatives.push(item[field]);
      if (alternatives.length === 3) break;
    }
  }
  // Keep a previously picked distractor visible on an older saved feedback page.
  if (picked && picked !== answer && !alternatives.includes(picked)) {
    alternatives[Math.max(0, alternatives.length - 1)] = picked;
  }
  const shift = retry && alternatives.length ? 1 + (rank(key + ':retry') + Math.max(0,round-1)) % alternatives.length : 0;
  const slot = (rank(key) + shift) % (alternatives.length + 1);
  alternatives.splice(slot, 0, answer);
  return alternatives;
}

// Provide pictures as a set: a solitary picture beside the correct choice
// would let children answer by spotting the different-looking card.
const symbols: Record<string, string> = {
  '你好（问候）':'👋', '嗨（打招呼）':'👋', 感谢:'🙏', 谢谢:'🙏', 再见:'👋',
  苹果:'🍎', 香蕉:'🍌', 梨:'🍐', 橙子:'🍊', 草莓:'🍓', 葡萄:'🍇', 西瓜:'🍉', 桃子:'🍑', 柠檬:'🍋',
  胡萝卜:'🥕', 西红柿:'🍅', 土豆:'🥔', 玉米:'🌽', 黄瓜:'🥒', 蔬菜:'🥬', 水果:'🍎',
  面条:'🍜', 米饭:'🍚', 面包:'🍞', 鸡蛋:'🥚', 鸡肉:'🍗', 汉堡包:'🍔', 三明治:'🥪', 蛋糕:'🍰', 冰淇淋:'🍦',
  果汁:'🧃', 牛奶:'🥛', 茶:'🍵', 水:'💧', 咖啡:'☕', 浇水:'💧', 碗:'🥣', 勺子:'🥄', 筷子:'🥢', 叉子:'🍴',
  老虎:'🐯', 猴子:'🐒', 狗:'🐶', 鸟:'🐦', 猫:'🐱', 鱼:'🐟', 兔子:'🐰', 熊:'🐻', 熊猫:'🐼', 大象:'🐘',
  马:'🐴', 绵羊:'🐑', 猪:'🐷', 鸭子:'🦆', 青蛙:'🐸', 牛:'🐄', 狮子:'🦁', 长颈鹿:'🦒', 鸡:'🐔',
  叶子:'🍃', 树:'🌳', 种子:'🌰', 种植:'🌱', 花:'🌸', 草:'🌿', 太阳:'☀️', 月亮:'🌙', 星星:'⭐',
  黑色:'⚫', 白色:'⚪', 黄色:'🟡', 蓝色:'🔵', 红色:'🔴', 绿色:'🟢', 橙色:'🟠', 棕色:'🟤', 紫色:'🟣', 颜色:'🎨',
  灯:'💡', 床:'🛏️', 门:'🚪', 椅子:'🪑', 盒子:'📦', 房子:'🏠', 学校:'🏫', 医院:'🏥', 超市:'🏪', 公园:'🌳',
  飞机:'✈️', 球:'⚽', 火车:'🚆', 小汽车:'🚗', 小船:'⛵', 自行车:'🚲', 公共汽车:'🚌', 地铁:'🚇', 出租车:'🚕',
  书:'📘', 书包:'🎒', '包；书包':'🎒', 铅笔:'✏️', 钢笔:'🖊️', 尺子:'📏', 眼镜:'👓', 电脑:'💻', 闹钟:'⏰', 时间:'🕒',
  手:'✋', 脸:'🙂', 眼睛:'👀', 鼻子:'👃', 嘴:'👄', 耳朵:'👂', '牙齿（一颗）':'🦷', 腿:'🦵', 手臂:'💪',
  帽子:'👒', '帽子（有帽檐）':'🧢', 衬衫:'👔', 短袖衫:'👕', 连衣裙:'👗', 袜子:'🧦', 短裤:'🩳', 外套:'🧥',
  开心的:'😄', 难过的:'😢', 生气的:'😠', 疲倦的:'🥱', 寒冷的:'🥶', 热的:'🥵',
  踢足球:'⚽', 放风筝:'🪁', 骑自行车:'🚴', 堆雪人:'⛄', 游泳:'🏊', 跑:'🏃', 读:'📖', 看:'👀', 听:'👂', 说:'🗣️',
  下雨的:'🌧️', 多云的:'☁️', 下雪的:'🌨️', 有风的:'🌬️', 晴朗的:'☀️', 雨伞:'☂️', 春天:'🌷', 夏天:'🏖️', 秋天:'🍂', 冬天:'⛄',
  礼物:'🎁', 圣诞老人:'🎅', 圣诞树:'🎄', 起床:'⏰', 去睡觉:'😴',
  兄弟:'👬',姐妹:'👭',爸爸:'👨',妈妈:'👩',老师:'🧑‍🏫',先生:'👨‍💼',对不起:'🙇',洗:'🫧',刷:'🪥',飞:'🪽',喜欢:'💓',是的:'✅',不:'❌',
  玩偶:'🧸',鱼肉:'🐟',饿的:'🍽️',口渴的:'🥤',半身裙:'👗',打扫:'🧹',玩具:'🧸',推:'🫸',大喊:'📣',攀爬:'🧗',拍球:'🏀',湖:'🏞️',小山:'⛰️',圣诞节:'🎄',卡片:'💌',新年:'🎆',
  欢乐的:'😊',快乐的:'😄',天气:'🌤️',最喜欢的:'💖',吃早饭:'🥣',去上学:'🎒',吃午饭:'🍱',回家:'🏡',吃晚饭:'🍽️',
  一:'①', 二:'②', 三:'③', 四:'④', 五:'⑤', 六:'⑥', 七:'⑦', 八:'⑧', 九:'⑨', 十:'⑩',
  十一:'⑪', 十二:'⑫', 十三:'⑬', 十四:'⑭', 十五:'⑮', 二十:'⑳', 三十:'㉚', 四十:'㊵', 五十:'㊿',
};
export const pictureFor = (meaning: string) => Object.prototype.hasOwnProperty.call(symbols, meaning) ? symbols[meaning] : undefined;
export function completePictures(choices: readonly string[]) {
  if (choices.length < 2) return false;
  const images = choices.map(pictureFor);
  return images.every(Boolean) && new Set(images).size === choices.length;
}
