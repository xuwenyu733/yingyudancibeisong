// Optional contrast practice after a response. No unearned progress or wallet activity.
type Entry = { spelling: string; meaning: string; id?: string };
const notes = new Map<string, string>();
for (const [forms, note] of [
  [
    'everyone/everybody',
    'Everyone has a turn. 也可以说 Everybody has a turn. 两个词在这里都表示每个人，课本拼写不同。',
  ],
  [
    'for this reason/therefore',
    'It rained. For this reason, we stayed in. 下雨是原因，留在家是结果。Because it rained, we stayed in. 先说原因。',
  ],
  [
    'fireman/firefighter',
    'My uncle is a fireman. 我叔叔是消防员。介绍不同性别的消防员都可以用 firefighter。',
  ],
  ['sick/ill', 'I am sick today. 我今天病了。I feel sick on the boat. 我在船上感到恶心。注意不同场景。'],
  ['happen', 'What happened? 发生什么了？I happened to see her. 我碰巧看见了她。第二句才明确有巧合。'],
  [
    'look forward to/expect',
    'I look forward to seeing you. 盼着见你。I expect to see you. 我预计会见到你。前一个 to 后接动名词，后一个接动词原形。',
  ],
  [
    'except/apart from',
    'Everyone except Tom came. 汤姆没来。Apart from Tom, Lily came too. 汤姆和莉莉都来了。看上下文判断加上还是排除。',
  ],
  [
    'get/arrive',
    '到学校可以说 get to school 或 arrive at school。到家说 get home 或 arrive home，home 前不加介词。',
  ],
  ['Mary/Marie/Anne/Annie', '中文译名可能相同，不能靠人物做的事推断拼写。请对照本册人物名和读音。'],
  [
    'UK/USA/Britain/America',
    '在整句里读一读。I live in the UK. I live in Britain. I live in the USA. I live in America. 两个缩写前都有 the。',
  ],
  [
    'metro/subway/underground',
    '去博物馆乘地铁，伦敦常说 the Underground，纽约常说 the subway，巴黎常说 the metro。具体叫法看城市。',
  ],
  [
    'little',
    'There is little salt. 几乎没有盐了。There is a little salt. 还有一点盐。a little dog 表示一只小狗。',
  ],
  ['few/a few', 'Few friends came. 几乎没朋友来。A few friends came. 来了几个朋友。这里说的是可以数的人。'],
  [
    'lie',
    'She lay on the grass yesterday. 她昨天躺在草地上。She lied yesterday. 她昨天说了谎。两个过去式不一样。',
  ],
  [
    'pepper',
    'Add a little black pepper. 加一点黑胡椒。Cut two red peppers. 切两个红甜椒。要数的是整只甜椒。',
  ],
  ['congratulation', '贺信可以说 a letter of congratulation。当面对伙伴说“祝贺你”，常用 Congratulations!'],
  ['internet/Internet', '大小写是两种书写风格。地图和视频都能在网上找到，活动本身不决定大小写。'],
  ['ruler', 'Use a ruler to draw. 用尺子画图。The king was a ruler. 国王是一位统治者。'],
] as const)
  for (const form of forms.split('/')) notes.set(form, note);
const shared = new Set(
  'two to too flower flour weather whether doctor Dr kilogram kilogramme kg practise practice dialogue dialog'.split(
    ' ',
  ),
);
const questions: Record<string, [string, string, string]> = {
  ruler: ['The king was a wise ruler. 这里指什么？', '统治者', '尺子'],
  lie: ['昨天躺在沙滩上，用哪个过去式？', 'lay', 'lied'],
  'look forward to': ['We look forward to ___ you.', 'seeing', 'see'],
  expect: ['We expect to ___ you.', 'see', 'seeing'],
  pepper: ['I need two red ___.', 'peppers', 'pepper'],
  except: ['Everyone except Tom came. 汤姆来了吗？', '没来', '来了'],
  'apart from': ['Apart from Tom, Lily came too. 汤姆来了吗？', '来了', '没来'],
  little: ['还有一点水，怎么说？', 'a little water', 'little water'],
  few: ['几乎没人参加，用哪个？', 'few', 'a few'],
  'a few': ['有几人参加，用哪个？', 'a few', 'few'],
  get: ['We get ___ at six.', 'home', 'to home'],
  arrive: ['We arrive ___ school at eight.', 'at', 'to'],
  congratulation: ['给获奖的伙伴送一句祝贺。', 'Congratulations!', 'Congratulation!'],
};
export function targetMeaning(w: Entry, prompt?: string) {
  if (prompt && w.spelling === 'ruler' && w.meaning.includes('尺子') && /draw/i.test(prompt)) return '尺子';
  if (prompt && w.spelling === 'pepper' && /salt|black/i.test(prompt)) return '胡椒';
  return w.meaning;
}
export function contrast(w: Entry) {
  if (!w.id?.startsWith('pep-g')) return '';
  const note = notes.get(w.spelling) || '';
  return (
    note + (shared.has(w.spelling) ? ' 本词和其他词共用这段录音。音标写法可能不同，请结合释义辨认。' : '')
  );
}
export function contrastQuestion(w: Entry) {
  if (!w.id?.startsWith('pep-g')) return;
  const row = questions[w.spelling];
  if (!row) return;
  const [prompt, answer, other] = row;
  return { prompt, answer, options: Math.random() < 0.5 ? [answer, other] : [other, answer] };
}
