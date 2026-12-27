import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { readStoredResult, readUnitPaper } from './saved-practice';
import { DAY_MS } from './learning-evidence';

// Formal unit tests never change study counts, points or learning intervals.
// But a submitted paper, including its correction screen, IS recent practice.
// Restrict the lookup to the child's own papers and the actual sampled words.
export type Exposure = { start: number; end: number };
export async function unitExposures(
  db: Prisma.TransactionClient, childId: string, unitIds: string[],
) {
  const result = new Map<string, Exposure>();
  if (!unitIds.length) return result;
  const papers = await db.practiceSession.findMany({
    where: { childId, mode: { in: [...new Set(unitIds)].map(id => 'unit-test:' + id) }, result: { not: null } },
    select: { createdAt: true, questions: true, result: true },
  });
  for (const session of papers) {
    if (!session.result) continue;
    try {
      const receipt = readStoredResult(session.result);
      const paper = readUnitPaper(session.questions);
      // Old scores recorded only the Shanghai day. They remain immutable;
      // exclude a sample conservatively if the two time ranges overlap.
      const day = Date.parse(receipt.day + 'T00:00:00+08:00');
      const precise = typeof receipt.unitSubmittedAt === 'string' ? Date.parse(receipt.unitSubmittedAt) : NaN;
      const interval = Number.isFinite(precise) ? { start: precise, end: precise }
        : { start: Math.max(+session.createdAt, day), end: day + DAY_MS - 1 };
      if (!Number.isFinite(interval.start)) continue;
      for (const word of paper.questions) result.set(word.id, interval);
    } catch (err) {
      if (!(err instanceof ConflictException)) throw err;
    }
  }
  return result;
}

export function recentUnitTest(exposure: Exposure | undefined, at: Date) {
  if (!exposure || exposure.start > +at || exposure.end <= +at - DAY_MS) return;
  return new Date(Math.min(exposure.end, +at));
}
