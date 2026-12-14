import { recallPace } from './recall-pace';
import { applyRating } from './srs';

const sample = (hits:number, count:number) => Array.from({length:count}, (_,i)=>({correct:i<hits}));
describe('personal review cadence',()=>{
  it('does not adapt on a tiny sample or when the child recovers',()=>{
    expect(recallPace(sample(0,7)).shortenHardWords).toBe(false);
    expect(recallPace(sample(5,8)).shortenHardWords).toBe(true);
    expect(recallPace(sample(7,10)).shortenHardWords).toBe(false);
  });
  it('only shortens long gaps for still fragile words after a scheduled success',()=>{
    const now = new Date('2026-12-14T07:00:00.000Z');
    const state = {box:4, intervalDays:7, ease:2.5, nextReviewAt:now, lapses:2, lastRating:3 as const};
    const proof = {productionStreak:2, guidedFormat:false, unresolved:false, shortenHardWords:true};
    expect(applyRating(state,3,now,proof)).toMatchObject({box:5,intervalDays:12});
    expect(applyRating({...state,lapses:1},3,now,proof).intervalDays).toBe(15);
    expect(applyRating(state,3,now,{...proof,productionStreak:3}).intervalDays).toBe(15);
    expect(applyRating(state,3,now,{...proof,shortenHardWords:false}).intervalDays).toBe(15);
    expect(applyRating(state,1,now,proof).intervalDays).toBe(1);
    expect(applyRating(state,3,new Date(+now-86400000),proof)).toEqual(state);
  });
});
