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
  if (stored?.courseVersion === catalogVersion) return stored;
  await cacheCourse(pack);
  requirePracticeProfile(profile);
  const packet = await startPractice(coursePracticeRequest({ mode: 'normal', unitId: pack.unitId }, pack.id));
  requirePracticeProfile(profile);
  if (!packet.sessionId || !packet.words.length) throw new Error('今天暂时没有可准备的单词，请明天再试');
  if (profile.childId !== packet.childId) throw new Error('题组与当前孩子不一致，请重新准备');
  const prepared = { ...decorateCoursePacket(packet, pack), preparedLesson: pack.id, courseVersion: catalogVersion };
  if (!rememberPreparedLesson(pack.id, prepared)) throw new Error('设备空间不足，课包未保存');
  return prepared;
}
import { learningCache } from './learning-shell';

const courseRoot = () => new URL((import.meta.env.BASE_URL || '/') + 'course-packs/', window.location.origin);
const courseAssetUrl = (asset: string) => new URL(asset, courseRoot()).href;
interface Catalog { version: number; lessons: CoursePack[] }
let catalogVersion = 0;
let catalog: Promise<CoursePack[]> | undefined;

export async function loadCourseCatalog() {
  catalog ??= (async () => {
    const response = await fetch(courseAssetUrl('manifest.json'));
    if (!response.ok) throw new Error('离线课程暂未加载');
    const data: Catalog = await response.json();
    catalogVersion = data.version;
    return expandCourseSamples(data.lessons);
  })();
  try { return await catalog; }
  catch (error) { catalog = undefined; throw error; }
}

async function cacheCourse(pack: CoursePack) {
  const cache = await learningCache();
  await cache.addAll([courseAssetUrl('manifest.json'), ...assetsForCourse(pack).map(courseAssetUrl)]);
}
