import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createPath } from '../pet-house/source-connected/navigation.mjs';
import {
  ROOM_LESSONS, createRoomLessonState, parseRoomLessonState, currentRoomLessonStep,
  advanceRoomLesson, answerRoomLesson, roomLessonEvidence, markRoomLessonHint,
} from '../pet-house/source-connected/room-language-lesson.mjs';

const text = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('desktop and mobile load the same domain rules and contracts', () => {
  const modules = readdirSync(new URL('../packages/learning-core/',import.meta.url)).filter(file => file.endsWith('.ts'));
  assert.ok(modules.length >= 12);
  for (const app of ['frontend-English', 'uniapp-English']) {
    for (const file of [...modules,'api.ts']) {
      const local = file === 'api.ts' ? 'types/' : 'utils/';
      const source = file === 'api.ts' ? 'contracts/' : 'learning-core/';
      assert.equal(text(app+'/src/'+local+file).trim(), "export * from '../../../packages/"+source+file.slice(0,-3)+"';");
    }
  }
});

test('all room task identifiers, steps, audio and resumed evidence match the learning service', () => {
  const dto = text('backend-English/src/study/dto/context-evidence.dto.ts').split('export const ROOM_LESSON_STEPS = {')[1].split('} as const')[0];
  const order = JSON.parse(('{' + dto.trim().slice(0,-1) + '}').replace('garden:', '"garden":').replaceAll("'",'"'));
  const allowed = text('packages/learning-core/room-lesson.ts').split('export const roomActivities = ')[1].split(' as const')[0];
  assert.deepEqual(JSON.parse(allowed.replaceAll("'",'"')).sort(),Object.keys(ROOM_LESSONS).sort());
  assert.deepEqual(Object.keys(order).sort(),Object.keys(ROOM_LESSONS).sort());
  for (const [activity, config] of Object.entries(ROOM_LESSONS)) {
    assert.deepEqual(config.steps, order[activity]);
    let state = createRoomLessonState(activity,randomUUID(),100);
    for (const id of config.steps) {
      const task = currentRoomLessonStep(state);
      assert.equal(task.stepId,id);
      assert.ok(statSync(new URL('../pet-house/source-connected/assets/course-audio/room-'+id+'.mp3',import.meta.url)).size>512);
      if (!state.stepIndex) state=markRoomLessonHint(state);
      for (const stage of task.stages) {
        assert.equal(stage.choices.filter(item=>item.id===stage.correct).length,1);
        state = answerRoomLesson(state,stage.correct).state;
        assert.deepEqual(parseRoomLessonState(JSON.stringify(state),activity),state);
      }
      state = advanceRoomLesson(state,200);
    }
    const result = roomLessonEvidence(state,'test-child');
    assert.deepEqual(result.steps.map(x=>x.stepId),config.steps);
    assert.equal(result.steps.filter(x=>x.assisted).length,1);
    assert.deepEqual(parseRoomLessonState(JSON.stringify(state),activity),state);
  }
});

test('moving or storing furniture invalidates navigation even when its list is reused', () => {
  const bounds={minX:-4,minZ:-4,maxX:4,maxZ:4};
  const obstacles=[{minX:-.6,minZ:-1,maxX:.6,maxZ:2}];
  const opts={bounds,obstacles,cellSize:.2};
  const route=settings=>createPath({x:-3,z:0},{x:3,z:0},settings);
  assert.ok(route(opts)?.length>1);
  for (const minZ of [-3,-4,-.2]) {
    obstacles[0].minZ=minZ;
    assert.deepEqual(route(opts),route(structuredClone(opts)));
  }
  bounds.maxZ=1;
  obstacles[0].minZ=-4;
  assert.equal(route(opts),null);
  obstacles.length=0;
  assert.equal(route(opts).length,1);
});
