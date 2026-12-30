// A conservative, reversible pilot rule. Use the child's latest scored,
// timely, unprompted probes, never answer speed, other children or game taps.
import type { Prisma } from '@prisma/client';
import { addDays, shanghaiDate } from '../common/day';
import { recentUnitTest, unitExposures } from './unit-exposure';
import { matchesRecallContent } from './learning-evidence';

export function recallPace(sample: ReadonlyArray<{correct:boolean}>) {
  const tested = sample.length;
  const correct = sample.reduce((n,item) => n + Number(item.correct),0);
  // The most recent probe alone must not flip a whole plan. Require
  // both the full sample and the sample without the latest result to agree.
  const older=correct-Number(sample[0]?.correct??false);
  return {tested,correct,shortenHardWords:tested>=8 && correct*10<tested*7 && older*10<(tested-1)*7};
}

export async function recentPace(db: Prisma.TransactionClient, childId: string, now: Date) {
  const day = shanghaiDate(now);
  const valid: Array<{ correct: boolean }> = [];
  // A legacy "clean" sample may overlap a completed unit test. Read only
  // enough pages to get forty genuinely unprompted first attempts.
  for (let skip = 0; valid.length < 40; skip += 40) {
    const attempts = await db.studyAttempt.findMany({
    where: {
      childId, day: {gte:addDays(day,-59), lte:day}, createdAt:{lte:now},
      word:{retired:false}, assessmentDays:{in:[7,30]}, diagnosticOnly:false, recallAssessment:true,
      recentExposure:false, outsideWindow:false, assisted:false, readingFallback:false, answerSupport:'independent',
      exposureGapSeconds:{gte:86400},
    },
    select:{ wordId:true, word:{select:{unitId:true,spelling:true,meaning:true}},
      spellingSnapshot:true,meaningSnapshot:true,createdAt:true,correct:true },
    orderBy:[{createdAt:'desc'},{id:'asc'}], skip, take:40,
    });
    const units = await unitExposures(db, childId, attempts.map(row => row.word.unitId));
    for (const row of attempts) {
      if (matchesRecallContent(row,row.word) && !recentUnitTest(units.get(row.wordId), row.createdAt)) {
        valid.push({ correct: row.correct });
      }
    }
    if (attempts.length < 40) break;
  }
  return recallPace(valid.slice(0,40));
}
