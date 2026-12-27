import { DAY_MS } from './learning-evidence';
import { forgettingRisk, loadRecallProbes, orderTraining, type WordHistory } from './forgetting-risk';
import type { Prisma } from '@prisma/client';

const now = new Date('2026-12-28T03:00:00Z');
const time = (days: number) => new Date(+now + days * DAY_MS);
function history(wordId: string, intervalDays = 4, elapsed = 4): WordHistory {
  return {
    wordId, createdAt: time(-40), lastStudiedAt: time(-elapsed), nextReviewAt: time(intervalDays - elapsed),
    intervalDays, lapses: 0, lastExerciseCorrect: true,
  };
}
const memory = (correct: boolean, gapDays = 7) => ({correct,at:time(-1),gapSeconds:gapDays*86400});

describe('transparent voluntary practice ranking', () => {
  it('ranks elapsed time against each scheduled interval, not raw elapsed days',()=>{
    const score = (interval:number, elapsed:number) => forgettingRisk(history('one', interval, elapsed),now).priority;
    expect(score(2,4)).toBeGreaterThan(score(8,4));
    expect(score(2,4)).toEqual(score(4,8));
    expect(Number.isFinite(score(0,1))).toBe(true);
    expect(forgettingRisk({...history('one'),lapses:6},now).priority).toBeGreaterThan(score(4,4));
  });

  it('gives genuine delayed recall a bounded, reversible weight',()=>{
    const row = history('word');
    const hit = forgettingRisk(row,now,memory(true));
    const miss = forgettingRisk(row,now,memory(false));
    expect(miss.priority).toBeGreaterThan(hit.priority);
    expect(hit.recall).toBeLessThan(forgettingRisk(row,now,memory(true,1)).recall);
    expect(forgettingRisk(row,now,memory(true,0.5)).recall).toBe(0);
    expect(forgettingRisk({...row,lastStudiedAt:now},now,memory(false)).recall).toBeLessThan(miss.recall);
    expect(forgettingRisk(row,now,{...memory(false),at:time(1)}).recall).toBe(0);
    expect(forgettingRisk(row,now,{...memory(false),at:time(-60)}).recall).toBeLessThan(miss.recall);
  });

  it('uses only the selected child and latest eligible first probes, excluding unit-test exposure',async()=>{
    let where: Prisma.StudyAttemptWhereInput | undefined;
    const probe = (wordId:string, unitId:string, correct:boolean, days:number) =>
      ({wordId,word:{unitId},correct,createdAt:time(days),exposureGapSeconds:7*86400});
    const db = {
      studyAttempt:{findMany:(request:{where:Prisma.StudyAttemptWhereInput})=>{
        where=request.where;
        return Promise.resolve([probe('x','one',false,-1),probe('x','one',true,-10),probe('y','two',false,-1)]);
      }},
      practiceSession:{findMany:()=>Promise.resolve([{
        createdAt:time(-1.25),questions:JSON.stringify({title:'unit',unitId:'two',questions:[{id:'y',spelling:'yes',meaning:'是'}]}),
        result:JSON.stringify({unitSubmittedAt:time(-1.2).toISOString(),day:'2026-12-26',total:1,correct:0}),
      }])},
    } as unknown as Prisma.TransactionClient;
    const selected = await loadRecallProbes(db,'child-a',['x','y'],now);
    expect(where).toMatchObject({
      childId:'child-a',wordId:{in:['x','y']},diagnosticOnly:false,assisted:false,readingFallback:false,
      recentExposure:false,recallAssessment:true,outsideWindow:false,answerSupport:'independent',
      exposureGapSeconds:{gte:86400},assessmentDays:{in:[7,30]},
    });
    expect(selected.get('x')?.correct).toBe(false);
    expect(selected.has('y')).toBe(false);
  });

  it('replays identical synthetic histories with different personal evidence and protects the oldest due item',()=>{
    const queue = [history('old',4,11),history('a'),history('b'),history('c'),history('later',7,1)];
    const weak = new Set(['a','b','c','later']);
    const choose = (miss:string)=> orderTraining(queue,weak,new Map([
      ['a',memory(miss!=='a')],['b',memory(miss!=='b')],['c',memory(miss!=='c')],['later',memory(false)],
    ]),now).slice(0,3).map(w=>w.wordId);
    expect(choose('c')).toEqual(['c','a','old']);
    expect(choose('b')).toEqual(['b','a','old']);
    expect(queue.map(w=>w.wordId)).toEqual(['old','a','b','c','later']);
    expect(orderTraining([],weak,new Map(),now)).toEqual([]);
  });
});
