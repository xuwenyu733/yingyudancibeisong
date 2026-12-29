import { shanghaiDate } from '../common/day';

export type Rating = 1 | 2 | 3;
export interface ReviewSnapshot {
  box: number;
  intervalDays: number;
  /** Historical export field only. Box and verified evidence drive the schedule. */
  ease: number;
  nextReviewAt: Date;
  lapses: number;
  lastRating: Rating;
}

// These are this application's review gaps, measured from the latest
// completed, scheduled review. Existing records retain their pending date.
export const REVIEW_GAPS = [1, 2, 4, 7, 15, 30, 60] as const;

export function defaultReviewState(now = new Date()): ReviewSnapshot {
  return { box: 1, intervalDays: 0, ease: 2.5, nextReviewAt: now, lapses: 0, lastRating: 1 };
}

// Counts come from this child's recorded first attempts. No client-supplied
// mastery, speed or streak can advance a review date.
export interface ReviewProof {
  productionStreak: number;
  unresolved: boolean;
  guidedFormat: boolean;
  readInstead?: boolean;
  shortenHardWords?: boolean;
}

export function applyRating(
  prev: ReviewSnapshot | null, rating: Rating, now = new Date(), proof?: ReviewProof,
): ReviewSnapshot {
  const current = prev ?? defaultReviewState(now);
  const today = shanghaiDate(now);
  // Voluntary practice before the due date can flag a weak word, but cannot
  // skip a scheduled interval or turn repeated taps into long-term recall.
  if (prev && shanghaiDate(prev.nextReviewAt) > today) {
    if (rating === 3) return { ...prev, lastRating: rating };
    // Early letter-tile/choice practice is an optional game. A correct answer
    // there gives no evidence for shortening or lengthening an existing gap.
    if (rating === 2 && (proof?.guidedFormat || proof?.readInstead)) return { ...prev };
    // A single hint in an early voluntary drill is weaker evidence than
    // a missed due review. Bring back one short check without losing the
    // child's stage or postponing an earlier date. No promotion or new lapse.
    if (rating === 2 && prev.box >= 3 && proof && !proof.unresolved) {
      const nextReviewAt = new Date(Math.min(+prev.nextReviewAt, +now + 2 * 86_400_000));
      return { ...prev, nextReviewAt, intervalDays: Math.max(1, Math.ceil((+nextReviewAt - +now) / 86_400_000)), lastRating:rating };
    }
  }
  const promote = !!prev && rating === 3;
  // Recognition alone can reach two days. For gaps beyond a week, require
  // production on distinct days. A still-open error in another skill gets
  // a near follow-up. These limits are conservative defaults for a pilot.
  const ceiling = !proof ? REVIEW_GAPS.length
    : proof.unresolved ? 1 : proof.productionStreak === 0 ? 2
    : proof.productionStreak === 1 ? (current.lapses >= 2 ? 3 : 4) : REVIEW_GAPS.length;
  // A correct meaning choice after an audio failure is not a memory
  // lapse. Keep (never increase) an established short gap, but do not
  // sign off on long-term recall or clear any unresolved mistake.
  if (prev && rating === 2 && proof?.guidedFormat && !proof.unresolved && current.box > 1) {
    // A built-in letter palette is not a recall failure. Leave the box
    // untouched and schedule a shorter independent check before promotion.
    const days=Math.min(3, Math.max(1,Math.ceil(current.intervalDays/2)));
    return {...current, intervalDays:days, lastRating:rating,nextReviewAt:new Date(+now+days*86400000)};
  }
  const switched = rating === 2 && proof?.readInstead;
  const box = promote ? Math.min(ceiling, Math.max(1, current.box) + 1)
    : switched ? Math.min(ceiling, 4, Math.max(1, current.box)) : 1;
  const standardDays = REVIEW_GAPS[box - 1];
  // Use actual delayed recall only on a difficult word at a scheduled step.
  // Keep its box, so a recovered skill immediately returns to the normal path.
  const shorten = promote && proof?.shortenHardWords && current.lapses >= 2 &&
    proof.productionStreak < 3 && standardDays >= 7;
  const intervalDays = shorten ? Math.ceil(standardDays * 0.75) : standardDays;
  return {
    box, intervalDays, lastRating: rating,
    ease: switched ? current.ease : Math.max(1.3, Math.min(3, current.ease + (rating === 1 ? -0.2 : rating === 2 ? -0.05 : 0.05))),
    lapses: current.lapses + (rating === 1 ? 1 : 0),
    nextReviewAt: new Date(now.getTime() + intervalDays * 86_400_000),
  };
}

export function endOfShanghaiDay(day: string): Date {
  return new Date(day + 'T15:59:59.999Z');
}

export function ratingToCorrect(rating: Rating): boolean {
  return rating >= 2;
}
