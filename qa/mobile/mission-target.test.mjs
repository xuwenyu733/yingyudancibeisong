import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewMission, taskAction, taskStudy } from '../../packages/learning-core/mission-target.ts';

const plan = { child: {textbookId:'abc'}, unit:{id:'u1'}, words:[], reviewDue:0, newBatchSize:3 };
const books = [
  {id:'other',units:[{id:'x',learnedCount:7}]},
  {id:'abc',units:[{id:'u1',learnedCount:3},{id:'u2',learnedCount:2},{id:'u3',learnedCount:0}]},
];

test('mission targets follow server metrics and tolerate pre-upgrade definitions', () => {
  assert.equal(reviewMission({key:'themed',metric:'review_correct'}),true);
  assert.equal(reviewMission({key:'review_correct_3'}),true);
  assert.equal(reviewMission({key:'review_correct_3',metric:'correct'}),false);
  assert.equal(taskAction({metric:'review_correct'}),'去复习');
  assert.equal(taskAction({claimed:true,metric:'review_correct'}),'再复习');
  assert.equal(taskAction({metric:'attempts'}),'去练习');
});

test('daily work routes to due reviews, then new words or a learned unit', () => {
  const due = {...plan, reviewDue:1};
  for (const reviewOnly of [true,false]) {
    assert.deepEqual(taskStudy(due,reviewOnly),{mode:'review',focus:'today'});
  }
  assert.deepEqual(taskStudy(plan,false),{mode:'normal',focus:'today'});
  assert.deepEqual(taskStudy(plan,true,books),{mode:'review',focus:'learned',unitId:'u1'});
  assert.deepEqual(taskStudy({...plan,newBatchSize:0,unit:null},false,books),{mode:'review',focus:'learned',unitId:'u2'});
  assert.equal(taskStudy(plan,true,[]),undefined);
  assert.equal(taskStudy({...plan,child:null},true,books),undefined);
  assert.equal(taskStudy({...plan,newBatchSize:0},false,[]),undefined);
  assert.equal(taskStudy({...plan,newBatchSize:0},true,[{id:'abc',units:[{locked:true,learnedCount:9}]}]),undefined);
});
