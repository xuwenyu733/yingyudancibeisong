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

const scenarioWords: Readonly<Record<string,RoomActivity>> = {
  lamp: 'home-lounge',
  sofa: 'home-lounge',
  light: 'home-lounge',
  couch: 'home-lounge',
  bed: 'home-bedroom',
  sleep: 'home-bedroom',
  pillow: 'home-bedroom',
  bedroom: 'home-bedroom',
  hat: 'home-closet',
  shoes: 'home-closet',
  shoe: 'home-closet',
  coat: 'home-closet',
  clothes: 'home-closet',
  read: 'home-study',
  book: 'home-study',
  bookshelf: 'home-study',
  shelf: 'home-study',
  buy: 'home-market',
  shop: 'home-market',
  apple: 'home-market',
  basket: 'home-market',
  shopping: 'home-market',
  gift: 'home-visit',
  friend: 'home-visit',
  visit: 'home-visit',
  welcome: 'home-visit',
  rain: 'home-weather',
  rainy: 'home-weather',
  sunny: 'home-weather',
  sun: 'home-weather',
  umbrella: 'home-weather',
  cake: 'home-party',
  party: 'home-party',
  birthday: 'home-party',
  candle: 'home-party',
};

export function courseRoomActivity(words: ReadonlyArray<Pick<PracticeWord, 'id' | 'spelling'>>, assessmentDays?: number, courseId?: CourseId): RoomActivity | undefined {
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
  if (words.some(word => word.spelling.trim().toLowerCase() === 'share')) return 'room-share';
  for (const word of words) {
    const term = word.spelling.trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(scenarioWords,term)) return scenarioWords[term];
  }
}
