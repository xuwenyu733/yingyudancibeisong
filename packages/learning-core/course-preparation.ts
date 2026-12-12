import { startPractice } from '@client/api';
import type { CoursePack } from '@client/utils/course-packs';
import type { PracticePacket } from '../contracts/api';
import { coursePracticeRequest, courseTrackSuffix } from './course-samples';
import {
  capturePracticeProfile, readPractice, readPracticeRecap, readPreparedLesson,
  rememberPreparedLesson, requirePracticeProfile,
} from './practice-storage';

export function courseDraft(pack: CoursePack) {
  return readPractice('normal|' + pack.unitId + '||' + courseTrackSuffix(pack.id));
}

type Download = (pack: CoursePack, packet: PracticePacket | null) => Promise<void>;
type Decorate = (packet: PracticePacket, pack: CoursePack) => PracticePacket;

export async function prepareLesson(pack: CoursePack, version: number, download: Download, decorate: Decorate) {
  const profile = capturePracticeProfile();
  if (!profile.childId) throw new Error('请先在线选择孩子档案');
  const stored = readPreparedLesson(pack.id);
  const prior = stored || courseDraft(pack);
  await download(pack, prior);
  requirePracticeProfile(profile);

  // Downloading media can outlast an answer, a tab switch, or a completed session.
  // Never overwrite a newer receipt or write an older snapshot of the child's answers.
  const latest = readPreparedLesson(pack.id);
  if (latest) return latest;
  if (prior && readPracticeRecap(prior.sessionId)) throw new Error('这组练习已完成，请回到首页查看结果。');
  const draft = courseDraft(pack);
  const packet = draft || await startPractice(coursePracticeRequest({ mode: 'normal', unitId: pack.unitId }, pack.id));
  requirePracticeProfile(profile);
  if (!packet.sessionId || !packet.words.length) throw new Error('今天暂时没有可准备的单词，请明天再试');
  if (profile.childId !== packet.childId) throw new Error('题组与当前孩子不一致，请重新准备');

  const current = readPreparedLesson(pack.id);
  if (current) return current;
  const chosen = courseDraft(pack) || packet;
  if (readPracticeRecap(chosen.sessionId)) throw new Error('这组练习已完成，请回到首页查看结果。');
  const { sessionId, childId, grade, title, words, assessmentDays } = chosen;
  const prepared = {
    ...decorate({ sessionId, childId, grade, title, words, assessmentDays }, pack),
    preparedLesson: pack.id, courseVersion: version,
  };
  if (!rememberPreparedLesson(pack.id, prepared)) throw new Error('设备空间不足，课包未保存');
  return prepared;
}
