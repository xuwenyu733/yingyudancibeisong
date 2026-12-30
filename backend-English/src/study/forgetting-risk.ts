import type { Prisma } from '@prisma/client';
import { shanghaiDate } from '../common/day';
import { DAY_MS, matchesRecallContent } from './learning-evidence';
import { endOfShanghaiDay } from './srs';
import { recentUnitTest, unitExposures } from './unit-exposure';

export type WordHistory = {
  wordId: string; createdAt: Date; lastStudiedAt: Date | null; nextReviewAt: Date;
  intervalDays: number; lapses: number; lastExerciseCorrect: boolean | null; recoveredDays?:number;
};
type Probe = { correct: boolean; at: Date; gapSeconds: number };

// Transparent pilot heuristic, not an estimated probability or a new SRS.
// Compare time since this child's last attempt with this word's scheduled
// interval. A second interval adds urgency, but extreme delays and historical
// mistakes are capped. No answer speed, game score or other child is an input.
// Testable assumptions: forgetting is likelier after a longer gap; a delayed
// unaided miss adds priority, success at a long delay reduces it. The probe
// weight halves at 30 days and falls again after intervening study.
export function forgettingRisk(row: WordHistory, at: Date, probe?: Probe) {
  const last = row.lastStudiedAt ?? row.createdAt;
  const days = Math.max(0, (+at - +last) / DAY_MS);
  const interval = Math.max(1, row.intervalDays);
  const elapsed = 6 * Math.min(2, days / interval);
  // Fade OLD lapses only after two or more days of successful unaided
  // production since the latest error. Never erase a fresh miss. Each
  // additional successful day halves the remaining penalty, up to 4 steps.
  const recovery = row.lastExerciseCorrect === true ? Math.min(4,Math.max(0,(row.recoveredDays ?? 0)-1)) : 0;
  const mistakes = 2 * Math.min(4, Math.max(0, row.lapses)) / (2 ** recovery) + (row.lastExerciseCorrect === false ? 3 : 0);
  let recall = 0;
  if (probe && probe.at <= at && probe.gapSeconds >= 86400) {
    const age = (+at - +probe.at) / DAY_MS;
    const weight = (last > probe.at ? 0.25 : 1) / (1 + age / 30);
    // Actual delay, not the nominal name of a 7- or 30-day test.
    const delay = Math.min(1, probe.gapSeconds / (7 * 86400));
    recall = weight * (probe.correct ? -4 * delay : 6 - 2 * delay);
  }
  return { elapsed, mistakes, recall, priority: elapsed + mistakes + recall };
}

// One batched query for these candidates only. Exclude corrected replays,
// assisted/late/diagnostic answers and older scores contaminated by a unit test.
export async function loadRecallProbes(db: Prisma.TransactionClient, childId: string, wordIds: string[], now: Date) {
  const latest = new Map<string, Probe>();
  if (!wordIds.length) return latest;
  const rows = await db.studyAttempt.findMany({
    where: {
      childId, wordId: { in: wordIds }, createdAt: { lte: now }, word: { retired: false },
      diagnosticOnly: false, recallAssessment: true, assessmentDays: { in: [7, 30] },
      recentExposure: false, outsideWindow: false, assisted: false, readingFallback: false,
      answerSupport: 'independent', exposureGapSeconds: { gte: 86400 },
    },
    select: { wordId: true, word: { select: { unitId: true, spelling: true, meaning: true } },
      spellingSnapshot: true, meaningSnapshot: true, createdAt: true, correct: true, exposureGapSeconds: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
  });
  const exams = await unitExposures(db, childId, rows.map(r => r.word.unitId));
  for (const row of rows) {
    if (latest.has(row.wordId) || row.exposureGapSeconds === null || !matchesRecallContent(row,row.word) ||
        recentUnitTest(exams.get(row.wordId), row.createdAt)) continue;
    latest.set(row.wordId, { at: row.createdAt, correct: row.correct, gapSeconds: row.exposureGapSeconds });
  }
  return latest;
}

// Rank only eligible words for a voluntary three-word drill. Preserve the
// regular queue and settlement caps. An old due word always gets a seat,
// even if several more recent misses would otherwise take all three.
export function orderTraining<T extends WordHistory>(
  candidates: readonly T[], weak: ReadonlySet<string>, probes: ReadonlyMap<string, Probe>, now: Date,
) {
  const end = endOfShanghaiDay(shanghaiDate(now));
  const ranked = candidates.map(row => ({
    row, due: row.nextReviewAt <= end, weak: weak.has(row.wordId),
    score: forgettingRisk(row, now, probes.get(row.wordId)).priority,
  }));
  const earlier = (a: T, b: T) => +a.nextReviewAt - +b.nextReviewAt ||
    +(a.lastStudiedAt ?? a.createdAt) - +(b.lastStudiedAt ?? b.createdAt) || a.wordId.localeCompare(b.wordId);
  ranked.sort((a,b) => Number(b.due) - Number(a.due) || Number(b.weak) - Number(a.weak) ||
    b.score - a.score || earlier(a.row, b.row));
  const ordered = ranked.map(item => item.row);
  const oldest = ranked.filter(item=>item.due).map(item=>item.row).sort(earlier)[0];
  if (oldest && ordered.indexOf(oldest) >= 3) {
    ordered.splice(ordered.indexOf(oldest), 1);
    ordered.splice(2, 0, oldest);
  }
  return ordered;
}
