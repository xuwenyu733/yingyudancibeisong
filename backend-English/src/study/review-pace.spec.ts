import { capacityForNewWords, dailyRecommendation } from './review-pace';

describe('voluntary review pacing', () => {
  const load = { reviewLimit:40, reviewed:0, due:0, scheduledTomorrow:0, olderTomorrow:0 };
  it('reserves capacity for follow-ups, keeps a review-only day when due work is saturated and counts completed reviews once', () => {
    expect(capacityForNewWords(load)).toBe(10);
    expect(capacityForNewWords({ ...load, due:30 })).toBe(5);
    expect(capacityForNewWords({ ...load, due:9, reviewed:21 })).toBe(5);
    expect(capacityForNewWords({ ...load, due:80 })).toBe(0);
    expect(capacityForNewWords({ ...load, scheduledTomorrow:40, olderTomorrow:40 })).toBe(1);
    expect(capacityForNewWords({ ...load, reviewLimit:0 })).toBe(1);
    expect(dailyRecommendation(30, 0, 1)).toBe(30);
    expect(dailyRecommendation(30, 0, 1, true)).toBe(1);
    expect(dailyRecommendation(3, 0, 10, true)).toBe(3);
    expect(dailyRecommendation(20, 9, 5, true)).toBe(9);
    expect(dailyRecommendation(4, 9, 5, true)).toBe(4);
  });
});
