// Optional comparisons after the child answers. They never update the graded
// attempt, spaced-repetition record, task progress or wallet.
type Entry = { spelling: string; meaning: string; id?: string; audioUrl?: string };
type Check = [prompt: string, answer: string, other: string, explanation: string];
type Topic = { meaning: RegExp; note: string; checks: Check[] };
const topics = new Map<string,Topic>();
function group(forms: string, meaning: RegExp, note: string, ...checks: Check[]) {
  for(const form of forms.split('/')) topics.set(form, {meaning,note,checks});
}

group('everyone/everybody', /每个人|大家/,
  'Everyone has a turn. 和 Everybody has a turn. 都是“每个人都能轮到一次”。两个词在这句话里可以互换，都用 has。',
  ['哪个词以 one 结尾？','everyone','everybody','every + one 拼成一个词。'],
  ['Everybody ___ a turn.','has','have','把每个人单独看，动词用 has。']);
group('for this reason/therefore', /因此|所以/,
  'It rained. For this reason, we stayed in. 下雨是原因，留在家是结果。也可以说 Because it rained, we stayed in.',
  ['It was cold. For this reason, we wore coats. 哪件事是原因？','天冷','穿外套','For this reason 指向前面的原因，后面说结果。'],
  ['We went indoors because it rained. 为什么进屋？','下雨了','我们进了屋','because 后面说的是原因。']);
group('fireman/firefighter', /消防员/,
  'My uncle is a fireman. 我叔叔是消防员。firefighter 可以用来介绍任何性别的消防员。',
  ['Lily is a ___. 她是一名消防员。','firefighter','fireman','firefighter 不限定性别。']);
group('sick/ill', /生病|不舒服|有病|患病/,
  'Ben is sick and has a fever. 本生病发烧了。I felt sick on the boat. 我在船上觉得恶心。要看具体情境。',
  ['She felt sick on the boat and almost threw up. 她有什么感觉？','恶心，想吐','很想睡觉','almost threw up 表示差点吐了。'],
  ['He is sick with the flu. 他怎么了？','得了流感','在晕船','with the flu 指明他患了什么病。']);
group('happen', /发生/,
  'What happened? 发生了什么？I happened to see her. 我碰巧看见了她。happen to do 表示碰巧做了某事。',
  ['哪句明确说“碰巧遇见了他”？','I happened to meet him.','What happened to him?','happened to meet 后面接的是动作。']);
const seeing: Check=['We look forward to ___ you.','seeing','see','这里的 to 是介词。后面跟动词时，用 seeing。'];
const see: Check=['We expect to ___ you.','see','seeing','expect to do 中，to 后面用动词原形。'];
const plans='I look forward to seeing you. 我盼着见你。I expect to see you. 我预计能见到你。';
group('look forward to',/期待|盼望/,plans,seeing,see);
group('expect',/期待|预计/,plans,see,seeing);
const exclude: Check=['Everyone except Tom came. 汤姆来了吗？','没来','来了','except 把汤姆排除在外。'];
const include: Check=['Apart from Tom, Lily came too. 汤姆来了吗？','来了','没来','too 表示“也”。汤姆和莉莉都来了。'];
const guests='大家指汤姆、莉莉和本。except Tom 只剩莉莉和本。apart from 还可以表示“除了……还有”，要看上下文。';
group('except',/除/,guests,exclude,include);
group('apart from',/除/,guests,include,exclude);
const home:Check=['We get ___ at six.','home','to home','这里的 home 表示回家的方向，前面不用 to。'];
const school:Check=['We arrive ___ school at eight.','at','to','表示到达学校可说 arrive at school 或 get to school。'];
const route='到车站可以说 get to the station 或 arrive at the station。回到家说 get home 或 arrive home。';
group('get',/到达/, route,home,['We get ___ the station at nine.','to','at','get to 后面跟 the station。']);
group('arrive',/到达/, route,school,['We arrive ___ before dark.','home','at home','arrive home 表示到家。']);
group('Mary/Marie',/玛丽/,
  'Mary 和 Marie 都可能译作玛丽。Mary 以 y 结尾，Marie 以 ie 结尾。听一听本册的名字，再对照拼写。',
  ['名牌上是 M a r i e，哪种拼法与它一致？','Marie','Mary','Marie 的最后两个字母是 ie。']);
group('Anne/Annie',/安妮/,
  'Anne 有四个字母，Annie 有五个字母。中文都可能译作安妮，拼写要看英文名牌。',
  ['英文名有四个字母，应该写哪个？','Anne','Annie','Anne 不含字母 i。']);
group('UK/USA/Britain/America',/美国|英国/,
  'I live in the UK. I live in Britain. I live in the USA. I live in America. 这里两个缩写前都有 the。',
  ['She lives in ___ UK.','the','不填','在这个句子里读作 in the UK。'],
  ['She lives in ___ America.','不填','the','常说 in America。']);
group('metro/subway/underground',/地铁|地下的/,
  '同样是坐地铁去博物馆，在伦敦常说 the Underground，在纽约常说 the subway，在巴黎常说 the metro。underground 也可表示“地下的”。',
  ['We took the subway to the museum. 交通工具是什么？','地铁','公交车','这里的 subway 指地铁，去哪里不影响词义。'],
  ['an underground passage 中 underground 是什么意思？','地下的','一辆地铁列车','它在形容 passage（通道）的位置。']);
group('little',/少量|小的|少的|不多/,
  'There is little salt. 几乎没有盐了。There is a little salt. 还有一点盐。a little dog 是一只小狗。',
  ['还有一点水，怎么说？','a little water','little water','有 a 表示还有一点，去掉 a 则强调几乎没有。'],
  ['a little dog 中 little 是什么意思？','小的','几乎没有','这里描述的是小狗的大小。']);
const few: Check=['几乎没人参加，用哪个？','few','a few','few 表示少到几乎没有。'];
const some: Check=['有几人参加，用哪个？','a few','few','a few 表示还有几个。'];
const quantity='Few friends came. 几乎没朋友来。A few friends came. 来了几个朋友。这里说的是可以数的人。';
group('few',/少|几个/,quantity,few,some);
group('a few',/少|几个/,quantity,some,few);
group('lie',/躺|说谎|撒谎/,
  'She lay on the grass yesterday. 她昨天躺在草地上。He lied to me. 他对我说了谎。',
  ['Ben ___ on the beach yesterday. 本昨天躺在沙滩上。','lay','lied','lie 表示“躺”时过去式是 lay。'],
  ['She ___ about her age. 她谎报了年龄。','lied','lay','lie 表示“说谎”时过去式是 lied。']);
group('pepper',/胡椒|甜椒/,
  'Add a little black pepper. 加一点黑胡椒。Cut two red peppers. 切两个红甜椒。整只甜椒可以数。',
  ['I need two red ___.','peppers','pepper','两个甜椒要用复数 peppers。'],
  ['Add a little black ___.','pepper','peppers','这里的黑胡椒是调味料，用不可数形式。']);
group('congratulation',/祝贺/,
  'a letter of congratulation 是一封贺信。朋友说 I won! 可以回答 Congratulations!',
  ['给获奖的伙伴送一句祝贺。','Congratulations!','Congratulation!','单独向人道贺时常用复数。']);
group('internet/Internet',/互联网|因特网/,
  'internet 和 Internet 都可以。课本的书写习惯可能不同，查地图或看视频都不决定大小写。',
  ['在句子中间表示互联网，哪种写法可用？','两种都可以','只能写 Internet','本课两种首字母大小写都接受。']);
group('ruler',/尺子|统治者/,
  'Use a ruler to draw. 用尺子画图。The king was a ruler. 国王是一位统治者。',
  ['The king was a wise ruler. 这里指什么？','统治者','尺子','king 是国王，wise ruler 指英明的统治者。'],
  ['I use a ruler to draw a line. 这里指什么？','尺子','统治者','draw a line 是画线，用到的工具是尺子。']);

// Link explanatory copy to the exact shared recording. Do not assign a
// phonetic transcription to a new recording just because its spelling matches.
const shared = new Map<string, { id: string; note: string }>();
for (const [id, forms, note] of [
  ['f499818bf50a9de317dc4398','two to too','two 表示二，to 可表示方向，too 可以表示也。这里听到的是单独读音。'],
  ['160b679f2c0c5def8f0ca208','flower flour','a flower 是一朵花，some flour 是一些面粉。'],
  ['e73f89a521aa6a4c01b89e57','weather whether','weather 指天气，whether 的意思是“是否”。'],
  ['7b1455bc1a88301bb6c53107','doctor Dr','Dr 是 doctor 的称呼缩写，用在姓名前。'],
  ['9998c2c197c864bbc6f10f2e','kilogram kilogramme kg','kilogram 和 kilogramme 都指千克，kg 是单位符号。'],
  ['236eef36e99c6dc9efaa3337','practise practice','英式英语常用 practise 作动词，practice 作名词。美式英语两种用法都可写 practice。'],
  ['e532a288fbd90175e9e9f4ba','dialogue dialog','dialogue 和 dialog 都可以表示对话，注意本册拼写。'],
] as const) {
  for (const form of forms.split(' ')) shared.set(form, {id,note});
}

function topicFor(w:Entry) {
  const topic=topics.get(w.spelling);
  return w.id?.startsWith('pep-g') && topic?.meaning.test(w.meaning) ? topic : undefined;
}

export function targetMeaning(w: Entry, prompt?: string) {
  if (!prompt || !topicFor(w)) return w.meaning;
  const has = (meaning:string)=>w.meaning.includes(meaning);
  if (w.spelling==='ruler') {
    if (has('尺子') && /\bdraw\b/i.test(prompt)) return '尺子';
    if (has('统治者') && /\bkingdom\b/i.test(prompt)) return '统治者';
  }
  if (w.spelling==='pepper') {
    if(has('胡椒') && /\b(salt|black)\b/i.test(prompt)) return '胡椒';
    if(has('甜椒') && /\b(red|green)\b/i.test(prompt)) return '甜椒';
  }
  if (w.spelling==='lie') {
    if(has('说谎') && /_____ to (you|me)\b/i.test(prompt)) return '说谎';
    if(has('躺') && /_____ on the grass/i.test(prompt)) return '躺';
  }
  if (w.spelling==='underground' && has('地铁') && /\b(take|took) the _____/i.test(prompt)) return '地铁';
  if (w.spelling==='sick' && /felt _____ on the boat/i.test(prompt)) return '恶心，想吐';
  return w.meaning;
}

export function contrast(w:Entry) {
  if(!w.id?.startsWith('pep-g'))return '';
  const sharedClip=shared.get(w.spelling);
  if (sharedClip && (!w.audioUrl || w.audioUrl.split(/[?#]/)[0].endsWith('/'+sharedClip.id+'.mp3'))) {
    return sharedClip.note+' 这组词共用同一段录音。音标有不同写法，不能只凭这段声音区分。';
  }
  return topicFor(w)?.note || '';
}
export function contrastChecks(w: Entry) {
  return (topicFor(w)?.checks ?? []).map(([prompt,answer,other,explanation])=>({
    prompt,answer,explanation,options:Math.random()<0.5?[answer,other]:[other,answer],
  }));
}
// Retain the single-question API for previous practice surfaces.
export function contrastQuestion(w: Entry) {
  return contrastChecks(w)[0];
}

// The child may have understood the meaning but written the other valid
// expression. Keep the exact-form check, explain what it measures.
export function alternateFormHint(word: Entry, entered: string) {
  if(!topicFor(word))return '';
  const input=entered.trim().toLowerCase();
  for (const pair of [['everybody','everyone'], ['metro','subway','underground'], ['Mary','Marie'], ['Anne','Annie']]) {
    const other=pair.find(key=>key.toLowerCase()===input);
    if (!other || other===word.spelling || !pair.includes(word.spelling)) continue;
    if(pair.includes('metro') && !word.meaning.includes('地铁'))continue;
    const why=pair.includes('everyone')?'这两个词都能表示“每个人”。':pair.includes('metro')?
      '这两个词都可以指地铁。':'两个英文名字的中文译名可能相同。';
    return why+'这题练的是课本里的拼写「'+word.spelling+'」。';
  }
  return '';
}
