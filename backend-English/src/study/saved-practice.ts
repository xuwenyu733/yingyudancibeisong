import { ConflictException } from '@nestjs/common';
import type { AnswerDto } from './dto/submit-session.dto';

type RecordValue = Record<string, unknown>;
type SavedWord = { id: string; spelling: string; meaning: string; usageCue?: string; alternatives?: string[] };
type SavedPacket = { title: string; unitId: string; questions: SavedWord[] };
export type StoredResult = RecordValue & { correct: number; total: number; day: string };

function unavailable(): never {
  throw new ConflictException('这组练习的记录不完整，请保留原档案并联系管理员核对。');
}
function object(value: unknown): value is RecordValue {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function parse(text: string): unknown {
  try { return JSON.parse(text) as unknown; } catch { return unavailable(); }
}

function hasQuestions(value: unknown): value is SavedWord[] {
  return Array.isArray(value) && value.length > 0 && value.every((q:unknown) =>
    object(q) && typeof q.id === 'string' && !!q.id &&
    typeof q.spelling === 'string' && typeof q.meaning === 'string' &&
    (q.usageCue == null || typeof q.usageCue === 'string') &&
    (q.alternatives == null || (Array.isArray(q.alternatives) &&
      q.alternatives.every((v:unknown)=>typeof v==='string'))));
}

export function readUnitPaper(text: string): SavedPacket {
  const paper = parse(text);
  if (!object(paper) || typeof paper.title !== 'string' || typeof paper.unitId !== 'string' ||
      !hasQuestions(paper.questions)) return unavailable();
  return { title:paper.title, unitId:paper.unitId, questions:paper.questions };
}

export function readStudyQuestions(text:string) {
  const words = parse(text);
  if (!hasQuestions(words) || words.some(word => !('unitId' in word) || typeof word.unitId !== 'string')) {
    return unavailable();
  }
  return words as (SavedWord & { unitId:string; timeWindowClosesAt?:string })[];
}

function hasSavedMistakes(value:unknown): boolean {
  return Array.isArray(value) && value.every((row:unknown)=>
    object(row) && typeof row.wordId==='string' && !!row.wordId &&
    typeof row.spelling==='string' && typeof row.meaning==='string' &&
    ['userAnswer','exercise','usageCue','answerCue','audioUrl'].every(key=>
      row[key]==null || typeof row[key]==='string'));
}

export function readStoredResult(text: string): StoredResult {
  const score = parse(text);
  if (!object(score) || typeof score.day !== 'string' ||
      typeof score.correct !== 'number' || !Number.isSafeInteger(score.correct) ||
      typeof score.total !== 'number' || !Number.isSafeInteger(score.total) ||
      score.total < 1 || score.correct < 0 || score.correct > score.total) return unavailable();
  if (score.unitTest != null && (!object(score.unitTest) || !hasSavedMistakes(score.unitTest.wrongs))) return unavailable();
  if (score.assessmentWrongs != null && !hasSavedMistakes(score.assessmentWrongs)) return unavailable();
  return score as StoredResult;
}

export function readSavedCheckpoint(text: string, finished = false) {
  const saved = parse(text);
  if (!object(saved) || !Array.isArray(saved.answers) || !saved.answers.every((a:unknown) =>
    object(a) && typeof a.wordId === 'string' && typeof a.answer === 'string')) return unavailable();
  if (!finished && (!Array.isArray(saved.steps) || typeof saved.cursor !== 'number' ||
      !Number.isInteger(saved.cursor) || saved.cursor < 0 || saved.cursor >= saved.steps.length)) return unavailable();
  return saved as RecordValue & { answers: AnswerDto[]; cursor?: number };
}
