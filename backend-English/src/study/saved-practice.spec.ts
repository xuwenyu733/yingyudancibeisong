import { ConflictException } from '@nestjs/common';
import { readSavedCheckpoint, readStoredResult, readStudyQuestions, readUnitPaper } from './saved-practice';
import { checkpointPaper } from './checkpoint-state';
import { unitTestSummary } from './unit-test';
import type { PrismaService } from '../prisma/prisma.service';

const words = [{ id:'w1', spelling:'paper', unitId:'u1', meaning:'纸' }];
const valid = {day:'2026-12-16',correct:1,total:1};
describe('existing study files', () => {
  it('recognizes valid older scores and keeps the whole receipt', () => {
    const score = {...valid,earnedPoints:10,extra:'older version'};
    expect(readStoredResult(JSON.stringify(score))).toEqual(score);
    expect(readStudyQuestions(JSON.stringify(words))).toEqual(words);
  });
  it('checks saved mistakes for unit tests and memory assessments, preserving valid legacy entries',()=>{
    const row={wordId:'w1',spelling:'paper',meaning:'纸'};
    for (const section of [(wrongs:unknown[])=>({unitTest:{unitId:'u1',title:'旧单元',wrongs}}),
      (wrongs:unknown[])=>({assessmentWrongs:wrongs})]) {
      const score={...valid,correct:0,...section([row])};
      expect(readStoredResult(JSON.stringify(score))).toEqual(score);
      for(const broken of [null,{},false,{...row,wordId:2},{...row,meaning:{}},{...row,spelling:null},{...row,userAnswer:[]}]) {
        expect(()=>readStoredResult(JSON.stringify({...score,...section([broken])}))).toThrow(ConflictException);
      }
    }
  });
  it.each(['not-json','null','{"correct":2,"total":1,"day":"2026-01-02"}'])('gives a controlled response for a damaged receipt %s', value => {
    expect(()=>readStoredResult(value)).toThrow(ConflictException);
  });
  it('keeps a damaged unit score out of the catalog without hiding the two other units',async()=>{
    const db={practiceSession:{findMany:()=>Promise.resolve([
      {mode:'unit-test:unit-a',result:JSON.stringify(valid)},
      {mode:'unit-test:unit-b',result:'{broken'},
      {mode:'unit-test:unit-c',result:null},
    ])}};
    const result=await unitTestSummary(db as unknown as PrismaService,'fixture');
    expect([...result.keys()]).toEqual(['unit-a','unit-c']);
    expect(result.get('unit-a')?.status).toBe('done');
    expect(result.get('unit-c')?.status).toBe('started');
  });
  it('does not issue an incomplete paper or treat a broken draft as a submission',()=>{
    expect(()=>readUnitPaper(JSON.stringify({questions:[]}))).toThrow(ConflictException);
    expect(()=>readStudyQuestions('[null]')).toThrow(ConflictException);
    expect(()=>readSavedCheckpoint('{"answers":[],"cursor":7,"steps":[]}')).toThrow(ConflictException);
    expect(()=>readSavedCheckpoint('{"answers":[false]}',true)).toThrow(ConflictException);
    expect(readSavedCheckpoint('{"answers":[]}',true).answers).toEqual([]);
  });
  it('keeps spelling and alternatives hidden until the unit test is marked',()=>{
    const paper=checkpointPaper({mode:'unit-test:u1',questions:JSON.stringify({unitId:'u1',title:'第一课',questions:[{...words[0],alternatives:['sheet']}]})});
    expect(paper.words[0]).toMatchObject({spelling:'',meaning:'纸'});
    expect(paper.words[0]).not.toHaveProperty('alternatives');
  });
});
