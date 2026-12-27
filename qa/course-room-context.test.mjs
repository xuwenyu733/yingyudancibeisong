import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {roomWordFocus} from '../pet-house/source-connected/room-word-focus.mjs';
import {courseRoomActivity} from '../packages/learning-core/course-samples.ts';
import {ROOM_LESSONS, ROOM_READ_ALONGS} from '../pet-house/source-connected/room-language-lesson.mjs';

const find = (spelling,meaning,grade=3,check) =>
  courseRoomActivity([{id:'word',spelling,meaning}],check,undefined,grade);

test('PEP activities match the lesson sense, grade and assessment window',()=>{
  assert.equal(find('water','浇水'),'room-water');
  assert.equal(find('turn on','打开（设备）'),'home-lounge');
  assert.equal(find('study','书房'),'home-study');
  assert.equal(find('go to bed','去睡觉'),'home-bedroom');
  assert.equal(find('plate','盘子'),'home-visit');
  assert.equal(find('pear','梨'),'home-market');
  assert.equal(find('cold','寒冷的'),'home-closet');
  assert.equal(find('cold','感冒',6),undefined);
  assert.equal(find('light','光'),undefined);
  assert.equal(find('read','读了'),undefined);
  assert.equal(find('Apple','公司名称'),undefined);
  assert.equal(find('dry','干燥的',3),undefined);
  assert.equal(find('dry','干燥的',9),'garden-junior');
  assert.equal(find('plant','植物',6,7),undefined);
  assert.equal(find('bed','床',3,30),undefined);
  assert.equal(find('constructor','无'),undefined);
});
test('actual school words only point to real recorded tasks with an optional bilingual story',()=>{
  const books=JSON.parse(readFileSync(new URL('../backend-English/src/data/pep-v1.json',import.meta.url),'utf8'));
  const activities=new Set();
  let n=0;
  for(const book of books)for(const [ix,u] of book.units.entries())for(const [index,[spelling,meaning]] of u.words.entries()){
    const id=find(spelling,meaning,book.grade);
    if(!id)continue;
    n++;
    const targetId=book.id+'-u'+String(ix+1).padStart(2,'0')+'-w'+String(index+1).padStart(3,'0');
    const target=roomWordFocus(targetId,id,'new-attempt');
    assert(target, targetId);
    assert.equal(target.spelling,spelling);
    assert.equal(target.meaning,meaning);
    assert.equal(new Set(target.choices).size,3);
    assert(target.choices.includes(spelling));
    assert.equal(roomWordFocus(targetId,'unknown','other'),null);
    assert(ROOM_LESSONS[id]?.steps.length,spelling);
    const story=ROOM_READ_ALONGS[id];
    assert.equal(story?.length,3);
    assert.equal(new Set(story.map(([en])=>en)).size,3);
    for(const [en,zh] of story)assert(/[A-Za-z]/.test(en)&&/[\u4e00-\u9fff]/u.test(zh));
    if(id==='garden-junior')assert(book.grade>=7);
    activities.add(id);
  }
  assert(n>0);
  assert.equal(activities.size,12);
});
