// A conservative, reversible pilot rule. Use the child's latest scored,
// timely, unprompted probes, never answer speed, other children or game taps.
import type { Prisma } from '@prisma/client';
import { addDays, shanghaiDate } from '../common/day';

export function recallPace(sample: ReadonlyArray<{correct:boolean}>) {
  const tested = sample.length;
  const correct = sample.reduce((n,item) => n + Number(item.correct),0);
  return { tested, correct, shortenHardWords: tested >= 8 && correct * 10 < tested * 7 };
}

export async function recentPace(db: Prisma.TransactionClient, childId: string, now: Date) {
  const day = shanghaiDate(now);
  const attempts = await db.studyAttempt.findMany({
    where: {
      childId, day: {gte:addDays(day,-59), lte:day}, createdAt:{lte:now},
      word:{retired:false}, assessmentDays:{in:[7,30]}, diagnosticOnly:false, recallAssessment:true,
      recentExposure:false, outsideWindow:false, assisted:false, answerSupport:'independent',
      exposureGapSeconds:{gte:86400},
    },
    select:{ correct:true }, orderBy:[{createdAt:'desc'},{id:'asc'}], take:40,
  });
  return recallPace(attempts);
}
