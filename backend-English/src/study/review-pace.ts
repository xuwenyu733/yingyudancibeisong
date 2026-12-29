// A voluntary planning aid. No new word, answer or point is ever rejected
// because a recommendation changed while someone was studying or offline.
export interface ReviewLoad {
  reviewLimit: number;
  reviewed: number;
  due: number;
  scheduledTomorrow: number;
  // Newly introduced words already count towards today's target. Exclude
  // them when computing capacity to avoid shrinking that target mid-round.
  olderTomorrow: number;
}

export function capacityForNewWords(load: ReviewLoad) {
  const busy = Math.max(load.reviewed + load.due, load.olderTomorrow);
  // Pilot guardrails: reserve space for later reviews beyond tomorrow and
  // one more first revisit per new word. When the queue is saturated
  // recommend review only, but keep explicit new-word study available.
  if(load.reviewLimit>0 && load.due>=load.reviewLimit)return 0;
  const ceiling = Math.floor(load.reviewLimit / 4);
  return Math.max(1, Math.min(ceiling, Math.floor((load.reviewLimit - busy) / 2)));
}

export function dailyRecommendation(limit: number, introduced: number, capacity: number, enabled?: boolean) {
  return enabled ? Math.min(limit, Math.max(introduced, capacity)) : limit;
}
