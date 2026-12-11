import { startPractice } from '../api';
import type { PracticePacket, PracticeWord } from '../types/api';
import { capturePracticeProfile, readPreparedLesson, rememberPreparedLesson, requirePracticeProfile } from './practice-storage';
import { coursePracticeRequest, expandCourseSamples, isSampleCourseId, type SampleCourseId } from './course-samples';

export { courseMatchesGrade, coursePracticeRequest, courseRoomActivity, courseTrackSuffix } from './course-samples';

export type CourseId = 'garden-v1' | 'science-v1' | SampleCourseId;
export interface CourseImage { src: string; column: number; row: number; columns: number; rows: number }
interface CourseWord { id: string; spelling: string; meaning: string; audio: string; exampleAudio: string; image?: CourseImage }
export interface CoursePack { id: CourseId; unitId: string; grade: number; title: string; description: string; cover: string; words: CourseWord[]; sample?: true; sourceId?: 'garden-v1' | 'science-v1' }

export const isCourseId = (value: unknown): value is CourseId => value === 'garden-v1' || value === 'science-v1' || isSampleCourseId(value);

export function coverForCourse(pack: CoursePack) { return courseAssetUrl(pack.cover); }

export function assetsForCourse(pack: CoursePack) {
  return [...new Set([pack.cover, ...pack.words.flatMap(word => [word.audio, word.exampleAudio, word.image?.src])].filter((asset): asset is string => !!asset))];
}

export function decorateCoursePacket(packet: PracticePacket, pack: CoursePack): PracticePacket {
  return {
    ...packet,
    words: packet.words.map((word): PracticeWord => {
      const item = pack.words.find(entry => entry.id === word.id);
      if (!item) return word;
      return {
        ...word,
        audioUrl: courseAssetUrl(item.audio),
        exampleAudioUrl: courseAssetUrl(item.exampleAudio),
        courseImage: item.image && { ...item.image, src: courseAssetUrl(item.image.src) },
      };
    }),
  };
}

export async function prepareCourse(pack: CoursePack) {
  const profile = capturePracticeProfile();
  if (!profile.childId) throw new Error('请先在线选择孩子档案');
  const stored = readPreparedLesson(pack.id);
  await cacheCourse(pack, stored);
  requirePracticeProfile(profile);
  if (stored) return stored;
  const packet = await startPractice(coursePracticeRequest({ mode: 'normal', unitId: pack.unitId }, pack.id));
  requirePracticeProfile(profile);
  if (!packet.sessionId || !packet.words.length) throw new Error('今天暂时没有可准备的单词，请明天再试');
  if (profile.childId !== packet.childId) throw new Error('题组与当前孩子不一致，请重新准备');
  const prepared = { ...decorateCoursePacket(packet, pack), preparedLesson: pack.id, courseVersion: catalogVersion };
  if (!rememberPreparedLesson(pack.id, prepared)) throw new Error('设备空间不足，课包未保存');
  return prepared;
}
import sourceCatalog from '../static/course-packs/manifest.json';
// #ifdef H5
import { learningCache } from './learning-shell';
// #endif

const catalogVersion = sourceCatalog.version;
const courseAssetUrl = (asset: string) => {
  // #ifdef H5
  return new URL((import.meta.env.BASE_URL || '/') + 'static/course-packs/' + asset, window.location.origin).href;
  // #endif
  // #ifndef H5
  return '/static/course-packs/' + asset;
  // #endif
};
export async function loadCourseCatalog() {
  return expandCourseSamples(sourceCatalog.lessons as CoursePack[]);
}
export async function isCourseMediaReady(pack: CoursePack, receipt: PracticePacket) {
  // #ifdef H5
  try {
    const cache = await learningCache();
    return (await missingMedia(cache, pack, receipt)).length === 0;
  } catch { return false; }
  // #endif
  // #ifndef H5
  return true;
  // #endif
}

// #ifdef H5
async function missingMedia(cache: Cache, pack: CoursePack, receipt: PracticePacket | null) {
  const urls = new Set(assetsForCourse(pack).map(courseAssetUrl));
  // Older saved tickets can refer to different files in the same pack.
  const base = new URL(courseAssetUrl((pack.sourceId || pack.id) + '/'));
  for (const word of receipt?.words || []) {
    for (const link of [word.audioUrl, word.exampleAudioUrl, word.courseImage?.src]) {
      try {
        if (!link) continue;
        const url = new URL(link, base);
        if (url.origin === base.origin && url.pathname.startsWith(base.pathname) && !url.username && !url.password) {
          url.hash = '';
          urls.add(url.href);
        }
      } catch { /* A local receipt cannot authorize fetching an external address. */ }
    }
  }
  const missing = await Promise.all([...urls].map(async url => (await cache.match(url))?.ok ? '' : url));
  return missing.filter(Boolean);
}
// #endif

async function cacheCourse(pack: CoursePack, receipt: PracticePacket | null) {
  // #ifdef H5
  const cache = await learningCache();
  const missing = await missingMedia(cache, pack, receipt);
  if (missing.length) await cache.addAll(missing.map(url => new Request(url, { cache:'reload' })));
  // #endif
  // #ifndef H5
  // The native package already contains these media files.
  void pack;
  // #endif
}
