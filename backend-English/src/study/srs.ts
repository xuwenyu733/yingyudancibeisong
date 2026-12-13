import { shanghaiDate } from '../common/day';

export type Rating = 1 | 2 | 3;
export interface ReviewSnapshot {
  box: number;
  intervalDays: number;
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

export function applyRating(prev: ReviewSnapshot | null, rating: Rating, now = new Date()): ReviewSnapshot {
  const current = prev ?? defaultReviewState(now);
  const today = shanghaiDate(now);
  // Voluntary practice before the due date can flag a weak word, but cannot
  // skip a scheduled interval or turn repeated taps into long-term recall.
  if (prev && rating === 3 && shanghaiDate(prev.nextReviewAt) > today) return { ...prev, lastRating: rating };
  const promote = !!prev && rating === 3;
  const box = promote ? Math.min(REVIEW_GAPS.length, Math.max(1, current.box) + 1) : 1;
  const intervalDays = REVIEW_GAPS[box - 1];
  return {
    box, intervalDays, lastRating: rating,
    ease: Math.max(1.3, Math.min(3, current.ease + (rating === 1 ? -0.2 : rating === 2 ? -0.05 : 0.05))),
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
