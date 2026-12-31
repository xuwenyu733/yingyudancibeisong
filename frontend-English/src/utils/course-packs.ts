import sourceCatalog from '../../public/course-packs/manifest.json';
import type { PracticePacket, PracticeWord } from '../types/api';
import { prepareLesson } from './course-preparation';
import { expandCourseSamples, isSampleCourseId, type SampleCourseId } from './course-samples';
import { downloadMedia, offlineMediaReady } from './course-media';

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
      if (!item || item.spelling!==word.spelling || item.meaning!==word.meaning) return word;
      return {
        ...word,
        audioUrl: courseAssetUrl(item.audio),
        exampleAudioUrl: courseAssetUrl(item.exampleAudio),
        courseImage: item.image && { ...item.image, src: courseAssetUrl(item.image.src) },
      };
    }),
  };
}

export function prepareCourse(pack: CoursePack) {
  return prepareLesson(pack, catalogVersion, cacheCourse, decorateCoursePacket);
}

const courseRoot = () => new URL((import.meta.env.BASE_URL || '/') + 'course-packs/', window.location.origin);
const courseAssetUrl = (asset: string) => new URL(asset, courseRoot()).href;
// The manifest ships with the same build as its cards and media. Starting a
// regular exercise must not depend on fetching an unrelated course catalog.
const catalogVersion = sourceCatalog.version;
export async function loadCourseCatalog() {
  return expandCourseSamples(sourceCatalog.lessons as CoursePack[]);
}

function courseMedia(pack: CoursePack, receipt: PracticePacket | null) {
  return {
    directory: courseAssetUrl((pack.sourceId || pack.id) + '/'),
    files: assetsForCourse(pack).map(courseAssetUrl),
    receipt,
  };
}

export function isCourseMediaReady(pack: CoursePack, receipt: PracticePacket) {
  return offlineMediaReady(courseMedia(pack, receipt));
}

function cacheCourse(pack: CoursePack, receipt: PracticePacket | null) {
  return downloadMedia(courseMedia(pack, receipt));
}
