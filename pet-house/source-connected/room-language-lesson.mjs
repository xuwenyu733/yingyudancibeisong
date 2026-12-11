export const ROOM_LESSON_VERSION = 1;
export const ROOM_LESSONS = Object.freeze({
  garden: { title: '给伙伴做草莓点心', steps: ['water', 'pick', 'put', 'share'], household: 'share', photoPhrase: 'share' },
  'garden-junior': { title: '校园科学小组', steps: ['dry', 'compare', 'record', 'explain'] },
  'garden-transfer': { title: '换个地方试一试 · 小阳台', steps: ['transfer-water', 'transfer-put'] },
  'garden-junior-transfer': { title: '换个地方试一试 · 植物观察台', steps: ['transfer-water', 'record'] },
  'room-water': { title: '给小屋的植物浇水', steps: ['water'], household: 'water', photoPhrase: 'water' },
  'room-share': { title: '和自己的伙伴分享', steps: ['share'], household: 'share', photoPhrase: 'share' },
});

const option = (id, label, icon, color, kind = id) => ({ id, label, icon, color, kind });
const step = (text, cue, scene, stages) => ({ text, cue, scene, stages });
const select = (choices, correct) => ({ choices, correct });

const can = option('can', '水壶', '🚿', '#6b9da3');
const plant = option('plant', '有小苗的花坛', '🌱', '#659657');
const bare = option('bare', '空花坛', '▧', '#c39a70', 'pot');
const bowl = option('bowl', '碗', '🥣', '#f7ca7c');
const basket = option('basket', '篮子', '🧺', '#c49860');
const plate = option('plate', '盘子', '🍽️', '#f4dcc4');
const shelf = option('shelf', '置物架', '▤', '#ae8b64');
const notebook = option('notebook', '记录本', '📓', '#8aa7bb');
const ruler = option('ruler', '尺子', '📏', '#f3ce76');
const jar = option('jar', '标本瓶', '▣', '#87bac0');

export const ROOM_LESSON_STEPS = Object.freeze({
  water: step('Water the plant.', '用水壶给小苗浇水。先找到工具，再选长着小苗的花坛。', 'garden', [
    select([basket, can, ruler], 'can'),
    select([bare, plant, option('stones', '石头花坛', '◉', '#a5b6bf', 'rock')], 'plant'),
  ]),
  pick: step('Pick two strawberries.', '选出刚好有两颗草莓的一组。', 'garden', [
    select([
      option('berries-3', '三颗草莓', '🍓🍓🍓', '#cf6582', 'berries'),
      option('berries-1', '一颗草莓', '🍓', '#cf6582', 'berries'),
      option('berries-2', '两颗草莓', '🍓🍓', '#cf6582', 'berries'),
    ], 'berries-2'),
  ]),
  put: step('Put the strawberries in the bowl.', '把草莓放进碗里。', 'kitchen', [
    select([bowl, plate, basket], 'bowl'),
  ]),
  share: step('Share the strawberries with your pet.', '把草莓端到伙伴的餐垫旁。', 'kitchen', [
    select([shelf, basket, option('pet-place', '伙伴的餐垫', '🐾', '#d89596', 'mat')], 'pet-place'),
  ]),
  dry: step('If the soil is dry, water it.', '只给土壤干燥的那盆浇水。观察土壤颜色和盆沿的提示。', 'lab', [
    select([
      option('wet', '深色土壤，有水珠', '💧', '#83a8b4', 'wet'),
      option('dry', '浅色土壤，有干纹', '☀️', '#c79768', 'dry'),
      option('empty-pot', '空盆，里面没有土', '▧', '#ae9ab4', 'pot'),
    ], 'dry'),
  ]),
  compare: step('Measure both plants. Which one is taller?', '先用尺子量一量，再选出更高的一株。', 'lab', [
    select([notebook, ruler, jar], 'ruler'),
    select([
      option('plant-short', '左边的植物', '🌱', '#82a97c', 'short'),
      option('plant-tall', '中间的植物', '🌿', '#82a97c', 'tall'),
      option('plant-equal', '两株一样高', '＝', '#a7a9b9', 'notebook'),
    ], 'plant-tall'),
  ]),
  record: step('Record the result in the notebook.', '把观察结果记到记录本里。', 'lab', [
    select([ruler, jar, notebook], 'notebook'),
  ]),
  explain: step('Why did you water the plant? Choose the best reason.', '想一想，需要浇水的线索来自哪里？', 'lab', [
    select([
      option('wet-reason', 'The soil was already wet.', '💧', '#a7bac2', 'wet'),
      option('dry-reason', 'The soil was dry.', '☀️', '#c79768', 'dry'),
      option('bowl-reason', 'The bowl was full.', '🥣', '#e1b86d', 'bowl'),
    ], 'dry-reason'),
  ]),
  'transfer-water': step('The soil in the blue pot is dry. Water the plant in the blue pot.', '找一找，哪盆植物的花盆是蓝色？', 'balcony', [
    select([
      option('rose-pot', '红色花盆', '🔴', '#c67679', 'pot'),
      option('mint-pot', '绿色花盆', '🟢', '#77a68b', 'pot'),
      option('blue-pot', '蓝色花盆', '🔵', '#5e8fc2', 'pot'),
    ], 'blue-pot'),
  ]),
  'transfer-put': step('Put the ripe strawberries on the plate.', '找盘子，把成熟的草莓放在上面。', 'balcony', [
    select([plate, bowl, basket], 'plate'),
  ]),
});

export function isRoomLesson(id) { return typeof id === 'string' && Object.hasOwn(ROOM_LESSONS, id); }

export function roomLessonKey(accountKey, activity) {
  return typeof accountKey === 'string' && accountKey.length > 0 && isRoomLesson(activity)
    ? 'word-quest-room-lesson:' + accountKey + ':' + activity + ':v' + ROOM_LESSON_VERSION
    : '';
}

export function createRoomLessonState(activity, attemptId, startedAt) {
  if (!isRoomLesson(activity)) throw new TypeError('Unknown room lesson');
  return { activity, version: ROOM_LESSON_VERSION, attemptId, startedAt, stepIndex: 0, actionIndex: 0, firstMiss: false, assisted: false, steps: [], completedAt: null };
}

export function currentRoomLessonStep(state) {
  const stepId = ROOM_LESSONS[state.activity]?.steps[state.stepIndex];
  if (!stepId) return null;
  const current = ROOM_LESSON_STEPS[stepId];
  if (state.activity === 'garden-junior-transfer' && stepId === 'record') {
    return { stepId, ...current, scene: 'balcony', stages: [select([notebook, jar, ruler], 'notebook')] };
  }
  return { stepId, ...current };
}

export function parseRoomLessonState(raw, activity) {
  try {
    const state = JSON.parse(raw);
    const order = ROOM_LESSONS[activity]?.steps;
    if (!order || state?.activity !== activity || state.version !== ROOM_LESSON_VERSION || typeof state.attemptId !== 'string' ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(state.attemptId) ||
        !Number.isSafeInteger(state.startedAt) || state.startedAt <= 0 ||
        !Number.isInteger(state.stepIndex) || state.stepIndex < 0 || state.stepIndex > order.length ||
        !Number.isInteger(state.actionIndex) || state.actionIndex < 0 ||
        typeof state.firstMiss !== 'boolean' || typeof state.assisted !== 'boolean' || !Array.isArray(state.steps) ||
        state.steps.length < state.stepIndex || state.steps.length > Math.min(state.stepIndex + 1, order.length)) return null;
    if (!state.steps.every((entry, index) => entry?.stepId === order[index] &&
        typeof entry.firstCorrect === 'boolean' && typeof entry.assisted === 'boolean')) return null;
    if (state.stepIndex === order.length) {
      if (!Number.isSafeInteger(state.completedAt) || state.completedAt < state.startedAt || state.actionIndex !== 0 ||
          state.firstMiss || state.assisted) return null;
    } else if (state.completedAt !== null ||
        state.actionIndex >= ROOM_LESSON_STEPS[order[state.stepIndex]].stages.length ||
        (state.steps.length > state.stepIndex && state.actionIndex !== ROOM_LESSON_STEPS[order[state.stepIndex]].stages.length - 1)) return null;
    return state;
  } catch { return null; }
}

export function markRoomLessonHint(state) {
  if (!currentRoomLessonStep(state) || state.steps.length !== state.stepIndex || state.assisted) return state;
  return { ...state, assisted: true };
}

export function answerRoomLesson(state, choice) {
  const current = currentRoomLessonStep(state);
  if (!current || state.steps.length !== state.stepIndex) return { state, result: 'ignored' };
  const stage = current.stages[state.actionIndex];
  if (!stage.choices.some((item) => item.id === choice)) return { state, result: 'ignored' };
  if (stage.correct !== choice) return { state: { ...state, firstMiss: true }, result: 'try-again' };
  if (state.actionIndex + 1 < current.stages.length) {
    return { state: { ...state, actionIndex: state.actionIndex + 1 }, result: 'next-action' };
  }
  const record = { stepId: current.stepId, firstCorrect: !state.firstMiss, assisted: state.assisted };
  return { state: { ...state, steps: [...state.steps, record] }, result: 'correct' };
}

export function advanceRoomLesson(state, now) {
  const current = currentRoomLessonStep(state);
  if (!current || state.steps.length !== state.stepIndex + 1) return state;
  const stepIndex = state.stepIndex + 1;
  const done = stepIndex === ROOM_LESSONS[state.activity].steps.length;
  return { ...state, stepIndex, actionIndex: 0, firstMiss: false, assisted: false, completedAt: done ? Math.max(now, state.startedAt) : null };
}

export function roomLessonEvidence(state, childId) {
  if (!state.completedAt || typeof childId !== 'string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(childId)) return null;
  const { activity, version, attemptId, steps, startedAt, completedAt } = state;
  return { activity, version, attemptId, childId, steps, startedAt, completedAt };
}
