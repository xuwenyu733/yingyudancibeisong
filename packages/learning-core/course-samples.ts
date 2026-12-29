import type { startPractice } from '@client/api';
import type { PracticeWord } from '../contracts/api';
import type { CourseId, CoursePack } from '@client/utils/course-packs';
import type { RoomActivity } from './room-lesson';

const gardenUnit = 'original-g2-home-v1-garden';
const scienceUnit = 'original-g7-science-v1-observe';

const samples = {
  'balcony-v1': {
    source: 'garden-v1', unitId: gardenUnit, grades: [1, 3], words: [2, 4, 5],
    title: '给阳台的小苗浇水', description: '听懂浇水、种子和叶子，再给小屋里的小苗浇水。',
    activity: 'room-water', target: 'water',
  },
  'garden-to-kitchen-v1': {
    source: 'garden-v1', unitId: gardenUnit, grades: [4, 6], words: [3, 5, 8],
    title: '给伙伴准备草莓', description: '认识草莓、叶子和生长，再听一句英语指令，与伙伴分享。',
    activity: 'room-share', target: 'strawberry',
  },
  'plant-notes-v1': {
    source: 'science-v1', unitId: scienceUnit, grades: [4, 6], words: [1, 2, 4],
    title: '写一条植物观察记录', description: '学会观察、记录和比较，再到小屋找出需要浇水的花盆。',
    activity: 'garden-junior', target: 'record',
  },
  'plant-evidence-v1': {
    source: 'science-v1', unitId: scienceUnit, grades: [7, 9], words: [4, 7, 8],
    title: '用证据解释观察结果', description: '练习比较、找证据和解释，再在小屋做一个有理由的判断。',
    activity: 'garden-junior', target: 'explain',
  },
} as const;

export type SampleCourseId = keyof typeof samples;
type CourseSample = typeof samples[SampleCourseId];
type PracticeRequest = Parameters<typeof startPractice>[0];

export function isSampleCourseId(value: unknown): value is SampleCourseId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(samples, value);
}

function wordIds(sample: CourseSample) {
  return sample.words.map(number => sample.unitId + '-w' + String(number).padStart(2, '0'));
}

export function expandCourseSamples(base: CoursePack[]): CoursePack[] {
  const variants = (Object.keys(samples) as SampleCourseId[]).flatMap(id => {
    const sample = samples[id];
    const source = base.find(course => course.id === sample.source);
    if (!source) return [];
    const ids = new Set(wordIds(sample));
    const words = source.words.filter(word => ids.has(word.id));
    if (words.length !== ids.size) return [];
    return [{
      ...source, id, title: sample.title, description: sample.description, words,
      grade: sample.grades[0], sample: true as const, sourceId: sample.source,
    }];
  });
  return [...base, ...variants];
}

export function courseMatchesGrade(id: CourseId, grade: number | undefined) {
  if (!grade) return false;
  if (id === 'garden-v1') return grade >= 1 && grade <= 3;
  if (id === 'science-v1') return grade >= 7 && grade <= 9;
  const [min, max] = samples[id].grades;
  return min <= grade && grade <= max;
}

export function courseTrackSuffix(courseId?: CourseId) {
  return isSampleCourseId(courseId) ? ':sample:' + courseId : '';
}

export function coursePracticeRequest(request: PracticeRequest, courseId?: CourseId): PracticeRequest {
  if (!isSampleCourseId(courseId) || request.mode === 'review' || request.focus) return request;
  const sample = samples[courseId];
  return { ...request, unitId: sample.unitId, wordIds: wordIds(sample) };
}

// Every destination reuses a recorded instruction or the optional story
// that follows it. Match the sense taught in this lesson, not just a homograph.
type RoomTerm = Pick<PracticeWord, 'id' | 'spelling'> & Partial<Pick<PracticeWord, 'meaning'>>;
const scenarioWords: Readonly<Record<string, readonly [RoomActivity, RegExp]>> = {
  lamp: ['home-lounge', /灯/], light: ['home-lounge', /灯/], sofa: ['home-lounge', /沙发/],
  couch: ['home-lounge', /沙发/], sit: ['home-lounge', /坐/], 'sit down': ['home-lounge', /坐/],
  'living room': ['home-lounge', /客厅/], 'turn on': ['home-lounge', /打开|开灯/],
  bed: ['home-bedroom', /床/], sleep: ['home-bedroom', /睡/], pillow: ['home-bedroom', /枕/],
  bedroom: ['home-bedroom', /卧室/], 'go to bed': ['home-bedroom', /睡/], 'good night': ['home-bedroom', /晚安/],
  night: ['home-bedroom', /夜|晚上/], window: ['home-bedroom', /窗/], star: ['home-bedroom', /星星|星辰/],
  moon: ['home-bedroom', /月亮|月球/], hat: ['home-closet', /帽/], shoe: ['home-closet', /鞋/],
  shoes: ['home-closet', /鞋/], clothes: ['home-closet', /衣/], coat: ['home-closet', /外套|大衣/],
  wear: ['home-closet', /穿|戴/], 'put on': ['home-closet', /穿|戴/], cold: ['home-closet', /寒|冷/],
  warm: ['home-closet', /暖/], read: ['home-study', /阅读|读书|^读$/], book: ['home-study', /书/],
  bookshelf: ['home-study', /书架/], shelf: ['home-study', /架/], schoolbag: ['home-study', /书包/],
  desk: ['home-study', /桌/], story: ['home-study', /故事/], study: ['home-study', /书房/],
  buy: ['home-market', /买/], shop: ['home-market', /店|购物/], apple: ['home-market', /苹果/],
  basket: ['home-market', /篮/], shopping: ['home-market', /购物/], 'go shopping': ['home-market', /购物/],
  market: ['home-market', /市场/], pear: ['home-market', /梨/], gift: ['home-visit', /礼/],
  friend: ['home-visit', /朋友|好友/], visit: ['home-visit', /访|做客|看望/], welcome: ['home-visit', /欢迎/],
  fruit: ['home-visit', /水果/], plate: ['home-visit', /盘/], table: ['home-visit', /桌/],
  tea: ['home-visit', /茶/], guest: ['home-visit', /客人/], rain: ['home-weather', /雨/],
  rainy: ['home-weather', /雨/], sunny: ['home-weather', /晴/], sun: ['home-weather', /太阳/],
  cloud: ['home-weather', /云/], umbrella: ['home-weather', /伞/], weather: ['home-weather', /天气/],
  cake: ['home-party', /蛋糕/], party: ['home-party', /聚会|派对/], birthday: ['home-party', /生日/],
  candle: ['home-party', /蜡烛/], 'birthday cake': ['home-party', /生日蛋糕/], box: ['home-party', /盒|箱/],
  ribbon: ['home-party', /丝带|缎带/], water: ['room-water', /浇|^水$/], seed: ['room-water', /种子/],
  leaf: ['room-water', /叶/], plant: ['room-water', /植物|种植/], green: ['room-water', /绿/],
  strawberry: ['room-share', /草莓/], pet: ['room-share', /宠物/], share: ['room-share', /分享/],
  cut: ['room-share', /切/], half: ['room-share', /一半/],
  pick: ['garden', /采摘|采$/], bowl: ['garden', /碗/], garden: ['garden', /花园/],
  flower: ['garden', /花/], bee: ['garden', /蜜蜂/], grow: ['garden', /成长|生长/],
  soil: ['garden-junior', /土/], dry: ['garden-junior', /干燥/], wet: ['garden-junior', /湿/],
  compare: ['garden-junior', /比较/], measure: ['garden-junior', /测量/], result: ['garden-junior', /结果/],
  record: ['garden-junior', /记录/], explain: ['garden-junior', /解释/], evidence: ['garden-junior', /证据/],
  difference: ['garden-junior', /差异|差别/], notebook: ['garden-junior', /笔记本/],
};

export function courseRoomActivity(words: ReadonlyArray<RoomTerm>, assessmentDays?: number, courseId?: CourseId, grade?: number): RoomActivity | undefined {
  const includes = (unitId: string, spellings: string[]) => words.some(word =>
    word.id.startsWith(unitId + '-w') && spellings.includes(word.spelling.trim().toLowerCase()));
  const garden = includes(gardenUnit, ['water', 'plant', 'strawberry']);
  const science = includes(scienceUnit, ['record', 'compare', 'explain']);
  if (assessmentDays) {
    if (assessmentDays !== 7) return;
    if (garden) return 'garden-transfer';
    if (science) return 'garden-junior-transfer';
    return;
  }
  if (isSampleCourseId(courseId)) {
    const sample = samples[courseId];
    if (includes(sample.unitId, [sample.target])) return sample.activity;
  }
  if (garden) return 'garden';
  if (science) return 'garden-junior';
  for (const word of words) {
    const term = word.spelling.trim();
    if (!Object.prototype.hasOwnProperty.call(scenarioWords, term)) continue;
    const [activity, sense] = scenarioWords[term];
    if (word.meaning !== undefined && !sense.test(word.meaning.trim())) continue;
    if (activity === 'garden-junior' && !(grade && grade >= 7)) continue;
    return activity;
  }
  return undefined;
}
