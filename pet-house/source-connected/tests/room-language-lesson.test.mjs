import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROOM_LESSONS, ROOM_LESSON_STEPS, advanceRoomLesson, answerRoomLesson, createRoomLessonState, currentRoomLessonStep,
  isRoomLesson, markRoomLessonHint, parseRoomLessonState, roomLessonEvidence, roomLessonKey,
} from '../room-language-lesson.mjs';

const id = '8bbdb8f8-eba5-4b8e-802a-f37b603160f9';

test('four room activities use explicit ordered steps and valid distinct choices', () => {
  const originals = ['garden', 'garden-junior', 'garden-transfer', 'garden-junior-transfer'];
  for (const activity of originals) {
    const lesson = ROOM_LESSONS[activity];
    assert.equal(new Set(lesson.steps).size, lesson.steps.length);
    for (const stepId of lesson.steps) {
      const step = ROOM_LESSON_STEPS[stepId];
      assert(step.text);
      assert(step.cue);
      for (const { choices, correct } of step.stages) {
        assert.equal(new Set(choices.map(item => item.id)).size, choices.length);
        assert(choices.some(item => item.id === correct));
      }
    }
  }
  assert.equal(isRoomLesson('__proto__'), false);
  assert.equal(roomLessonKey('', 'garden'), '');
  assert.notEqual(roomLessonKey('child-A', 'garden'), roomLessonKey('child-B', 'garden'));
  assert.notEqual(roomLessonKey('child-A', 'garden'), roomLessonKey('child-A', 'garden-transfer'));
});

test('household samples reuse the original recorded steps and emit separate one-step receipts', () => {
  for (const [activity, ids, step] of [
    ['room-water', ['can','plant'], 'water'],
    ['room-share', ['pet-place'], 'share'],
  ]) {
    assert.deepEqual(ROOM_LESSONS[activity].steps, [step]);
    let state = createRoomLessonState(activity,id,1000);
    for (const choice of ids) ({state}=answerRoomLesson(state,choice));
    assert.equal(roomLessonEvidence(state,'child-a'),null);
    state=advanceRoomLesson(state,1010);
    assert.deepEqual(roomLessonEvidence(state,'child-a').steps,[{stepId:step,firstCorrect:true,assisted:false}]);
    assert.equal(roomLessonEvidence(state,'child-a').activity,activity);
    assert(parseRoomLessonState(JSON.stringify(state),activity));
  }
  assert.equal(ROOM_LESSONS.garden.steps.length,4);
});

test('water needs two actions, first wrong selection and hints survive reload, and controls cannot skip a step', () => {
  let state = createRoomLessonState('garden', id, 1000);
  assert.equal(advanceRoomLesson(state, 1001), state);
  assert.equal(answerRoomLesson(state, 'unknown').state, state);
  ({ state } = answerRoomLesson(state, 'can'));
  assert.equal(state.actionIndex, 1);
  assert.equal(state.steps.length, 0);
  ({ state } = answerRoomLesson(state, 'bare'));
  assert.equal(state.firstMiss, true);
  state = markRoomLessonHint(state);
  state = parseRoomLessonState(JSON.stringify(state), 'garden');
  assert.equal(state.actionIndex, 1);
  assert.equal(state.assisted, true);
  ({ state } = answerRoomLesson(state, 'plant'));
  assert.deepEqual(state.steps[0], { stepId: 'water', firstCorrect: false, assisted: true });
  assert.equal(answerRoomLesson(state, 'plant').state, state);
  state = advanceRoomLesson(state, 1005);
  assert.equal(currentRoomLessonStep(state).stepId, 'pick');
  assert.equal(state.assisted, false);
  assert.equal(state.firstMiss, false);
});

test('novel balcony evidence requires completion, separates support, and is repeatable for sync deduplication', () => {
  let state = createRoomLessonState('garden-transfer', id, 1000);
  assert.equal(roomLessonEvidence(state, 'child-a'), null);
  ({ state } = answerRoomLesson(state, 'blue-pot'));
  state = advanceRoomLesson(state, 1010);
  state = markRoomLessonHint(state);
  ({ state } = answerRoomLesson(state, 'plate'));
  state = advanceRoomLesson(state, 1020);
  const restored = parseRoomLessonState(JSON.stringify(state), 'garden-transfer');
  const receipt = roomLessonEvidence(restored, 'child-a');
  assert.deepEqual(receipt, {
    activity: 'garden-transfer', version: 1, startedAt: 1000, completedAt: 1020, attemptId: id, childId: 'child-a',
    steps: [
      { stepId: 'transfer-water', firstCorrect: true, assisted: false },
      { stepId: 'transfer-put', firstCorrect: true, assisted: true },
    ],
  });
  assert.equal(roomLessonEvidence(restored, null), null);
  assert.equal(roomLessonEvidence(restored, '../child-a'), null);
  assert.equal(parseRoomLessonState(JSON.stringify(state), 'garden'), null);
  assert.equal(parseRoomLessonState(JSON.stringify({ ...state, version: 2 }), 'garden-transfer'), null);
  assert.equal(parseRoomLessonState(JSON.stringify({ ...state, steps: state.steps.slice(1) }), 'garden-transfer'), null);
});

test('every replayable room phrase has its own Chinese meaning, independent of the action hint', () => {
  for (const [id, step] of Object.entries(ROOM_LESSON_STEPS)) {
    assert.match(step.meaning, /[\u4e00-\u9fff]/, id);
    assert.ok(step.meaning.length < 60, id);
  }
  assert.equal(ROOM_LESSON_STEPS.water.meaning, '给小苗浇水。');
  assert.notEqual(ROOM_LESSON_STEPS.water.meaning, ROOM_LESSON_STEPS.water.cue);
});
