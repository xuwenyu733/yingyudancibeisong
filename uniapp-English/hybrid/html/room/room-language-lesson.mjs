export const ROOM_LESSON_VERSION = 1;
export const ROOM_LESSONS = Object.freeze({
  'home-lounge': {"title":"给阅读角开盏灯","area":"客厅","household":"lamp","steps":["sit-down","light-up"]},
  'home-bedroom': {"title":"和伙伴说晚安","area":"卧室","household":"bedtime","steps":["bed-time","soft-pillow"]},
  'home-closet': {"title":"出门前穿戴好","area":"衣帽间","steps":["wear-hat","wear-shoes"]},
  'home-study': {"title":"给新书找个家","area":"书房","household":"read","steps":["find-book","shelf-book"]},
  'home-market': {"title":"帮伙伴买水果","area":"商店","steps":["take-basket","choose-apple"]},
  'home-visit': {"title":"给朋友准备惊喜","area":"做客","steps":["say-hello","serve-plate"]},
  'home-weather': {"title":"看天气准备出门","area":"天气","steps":["rain-ready","sun-ready"]},
  'home-party': {"title":"筹备生日小聚会","area":"庆祝日","household":"cheer","steps":["birthday-cake","birthday-gift"]},
  garden: { title: '给伙伴做草莓点心', steps: ['water', 'pick', 'put', 'share'], household: 'share', photoPhrase: 'share' },
  'garden-junior': { title: '校园科学小组', household:'water', steps: ['dry', 'compare', 'record', 'explain'] },
  'garden-transfer': { title: '换个地方试一试 · 小阳台', steps: ['transfer-water', 'transfer-put'] },
  'garden-junior-transfer': { title: '换个地方试一试 · 植物观察台', steps: ['transfer-water', 'record'] },
  'room-water': { title: '给小屋的植物浇水', steps: ['water'], household: 'water', photoPhrase: 'water' },
  'room-share': { title: '和自己的伙伴分享', steps: ['share'], household: 'share', photoPhrase: 'share' },
});

// Optional read-alongs use only local text. They are separate from the
// recorded assessment, its receipts and its learning score.
export const ROOM_READ_ALONGS = Object.freeze({
  'home-lounge': [
    ['Come into the living room.', '来客厅吧。'],
    ['Turn on the lamp.', '把台灯打开。'],
    ['Sit on the sofa and read with me.', '坐在沙发上，和我一起读书吧。'],
  ],
  'home-bedroom': [
    ['A star shines outside my window.', '窗外有一颗星星在闪。'],
    ['The moon looks like a little boat.', '月亮像一只小船。'],
    ['Time to go to bed. Good night!', '该上床睡觉了。晚安！'],
  ],
  'home-closet': [
    ['It is cold outside.', '外面很冷。'],
    ['Put on your coat and hat.', '穿好外套，戴好帽子。'],
    ['Now you are nice and warm!', '现在你暖和多啦！'],
  ],
  'home-study': [
    ['My schoolbag is on the desk.', '我的书包在课桌上。'],
    ['I take out a book and read a story.', '我拿出一本书，读了个故事。'],
    ['Back on the shelf it goes!', '书又回到书架上啦！'],
  ],
  'home-market': [
    ['We go shopping at the market.', '我们去市场买东西。'],
    ['I buy an apple and a pear.', '我买了一个苹果和一个梨。'],
    ['The pear rolls out of my basket!', '梨从我的篮子里滚出来啦！'],
  ],
  'home-visit': [
    ['My friend comes to visit.', '我的朋友来家里做客。'],
    ['I put a plate of fruit on the table.', '我把一盘水果放上桌。'],
    ['We have tea and talk.', '我们喝茶聊天。'],
  ],
  'home-weather': [
    ['What is the weather like?', '天气怎么样？'],
    ['A cloud hides the sun. Here comes the rain!', '云挡住了太阳。下雨啦！'],
    ['We share one big umbrella.', '我们一起撑一把大伞。'],
  ],
  'home-party': [
    ['It is time for a birthday party.', '生日聚会开始啦。'],
    ['There is one candle on the cake.', '蛋糕上有一根蜡烛。'],
    ['What is in the gift box?', '礼物盒里有什么呢？'],
  ],
  'room-water': [
    ['I plant a seed.', '我种下一颗种子。'],
    ['I water it every day.', '我每天给它浇水。'],
    ['Look! A little green leaf!', '看！一片小绿叶！'],
  ],
  'room-share': [
    ['I have a strawberry.', '我有一颗草莓。'],
    ['I cut it in half.', '我把它切成两半。'],
    ['One half is for my pet!', '一半留给我的小伙伴！'],
  ],
  garden: [
    ['A flower opens in the garden.', '花园里一朵花开了。'],
    ['A bee lands on it.', '一只蜜蜂落在花上。'],
    ['Soon a strawberry will grow here.', '这里很快会长出一颗草莓。'],
  ],
  'garden-junior': [
    ['I compare two plants by the window.', '我比较窗边的两株植物。'],
    ['I measure each one and record the result.', '我测量每一株的高度并记录结果。'],
    ['What evidence can explain the difference?', '什么证据能解释这种差异？'],
  ],
});

const option = (id, label, icon, color, kind = id) => ({ id, label, icon, color, kind });
const step = (text, meaning, cue, scene, stages) => ({ text, meaning, cue, scene, stages });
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

const mat = option('mat', '餐垫', '🐾', '#d89596');
const everyday = {
  sofa: option("sofa", "沙发", "🛋️", "#e5a148"),
  lamp: option("lamp", "台灯", "💡", "#f4bf65"),
  book: option("book", "书本", "📗", "#438979"),
  pillow: option("pillow", "枕头", "☁️", "#a8c7db"),
  bed: option("bed", "小床", "🛏️", "#8da1d1"),
  shoes: option("shoes", "鞋子", "👟", "#c56651"),
  hat: option("hat", "帽子", "👒", "#eda748"),
  apple: option("apple", "苹果", "🍎", "#d84243"),
  gift: option("gift", "礼物盒", "🎁", "#8b76b7"),
  umbrella: option("umbrella", "雨伞", "☂️", "#6b96c8"),
  cake: option("cake", "生日蛋糕", "🎂", "#d9788e"),
};

export const ROOM_LESSON_STEPS = Object.freeze({
  'sit-down': step("Find the sofa.", '找一找沙发。', "找一张有靠背、可以坐下的沙发。", "客厅", [select([everyday.book, everyday.sofa, everyday.lamp], 'sofa')]),
  'light-up': step("Turn on the lamp.", '把台灯打开。', "lamp 是灯。找能照亮阅读角的物品。", "客厅", [select([everyday.lamp, shelf, everyday.sofa], 'lamp')]),
  'bed-time': step("Where can I sleep?", '我可以在哪儿睡觉？', "sleep 是睡觉。找一张可以躺下休息的床。", "卧室", [select([shelf, everyday.lamp, everyday.bed], 'bed')]),
  'soft-pillow': step("I need a soft pillow.", '我需要一个软软的枕头。', "pillow 是枕头，躺下时可以把头放在上面。", "卧室", [select([everyday.hat, everyday.pillow, everyday.book], 'pillow')]),
  'wear-hat': step("Put on your hat.", '戴上你的帽子。', "hat 戴在头上，有宽宽的帽檐。", "衣帽间", [select([everyday.hat, everyday.shoes, everyday.book], 'hat')]),
  'wear-shoes': step("Put your shoes on before you go out.", '出门前穿好鞋子。', "shoes 是鞋子。出门前把它们穿在脚上。", "衣帽间", [select([everyday.pillow, everyday.hat, everyday.shoes], 'shoes')]),
  'find-book': step("Pick a book to read.", '挑一本书来读。', "read 是阅读。找一本有封面和书页的书。", "书房", [select([bowl, everyday.book, plant], 'book')]),
  'shelf-book': step("Put it on the shelf.", '把它放在架子上。', "shelf 是置物架。找能分层放书的家具。", "书房", [select([shelf, mat, everyday.bed], 'shelf')]),
  'take-basket': step("Take a basket for your shopping.", '购物时带上一个篮子。', "basket 是提篮，可以装买好的东西。", "商店", [select([plate, ruler, basket], 'basket')]),
  'choose-apple': step("Buy a red apple.", '买一个红苹果。', "apple 是苹果。找一个红色的水果。", "商店", [select([everyday.apple, everyday.book, everyday.gift], 'apple')]),
  'say-hello': step("Choose a gift for your friend.", '为你的朋友挑一份礼物。', "gift 是礼物。找扎着丝带的盒子。", "做客", [select([everyday.bed, everyday.lamp, everyday.gift], 'gift')]),
  'serve-plate': step("Serve the fruit on a plate.", '把水果盛在盘子里端上来。', "plate 是盘子。选一个扁平的餐具装水果。", "做客", [select([basket, plate, notebook], 'plate')]),
  'rain-ready': step("It is raining. Take an umbrella.", '下雨了，带把伞吧。', "raining 是正在下雨。找一件可以挡雨的东西。", "天气", [select([everyday.umbrella, everyday.book, everyday.lamp], 'umbrella')]),
  'sun-ready': step("Now it is sunny. Wear a hat.", '现在出太阳了，戴顶帽子吧。', "sunny 是晴朗的。找一顶遮阳帽。", "天气", [select([everyday.apple, everyday.hat, mat], 'hat')]),
  'birthday-cake': step("Find the birthday cake.", '找一找生日蛋糕。', "birthday cake 是生日蛋糕，上面有奶油和蜡烛。", "庆祝日", [select([everyday.apple, basket, everyday.cake], 'cake')]),
  'birthday-gift': step("Which box has a ribbon on it?", '哪个盒子上系着丝带？', "ribbon 是丝带。找有蝴蝶结的礼物盒。", "庆祝日", [select([{...everyday.gift,label:'丝带礼盒'},option('plain-box','普通纸盒','📦','#c19a60'),option('star-box','星星纸盒','🌟','#559f9d')], 'gift')]),
  water: step('Water the plant.', '给小苗浇水。', '用水壶给小苗浇水。先找到工具，再选长着小苗的花坛。', 'garden', [
    select([basket, can, ruler], 'can'),
    select([bare, plant, option('stones', '石头花坛', '◉', '#a5b6bf', 'rock')], 'plant'),
  ]),
  pick: step('Pick two strawberries.', '摘两颗草莓。', '选出刚好有两颗草莓的一组。', 'garden', [
    select([
      option('berries-3', '三颗草莓', '🍓🍓🍓', '#cf6582', 'berries'),
      option('berries-1', '一颗草莓', '🍓', '#cf6582', 'berries'),
      option('berries-2', '两颗草莓', '🍓🍓', '#cf6582', 'berries'),
    ], 'berries-2'),
  ]),
  put: step('Put the strawberries in the bowl.', '把草莓放进碗里。', '把草莓放进碗里。', 'kitchen', [
    select([bowl, plate, basket], 'bowl'),
  ]),
  share: step('Share the strawberries with your pet.', '和你的宠物分享草莓。', '把草莓端到伙伴的餐垫旁。', 'kitchen', [
    select([shelf, basket, option('pet-place', '伙伴的餐垫', '🐾', '#d89596', 'mat')], 'pet-place'),
  ]),
  dry: step('If the soil is dry, water it.', '如果土干了，就浇点水。', '只给土壤干燥的那盆浇水。观察土壤颜色和盆沿的提示。', 'lab', [
    select([
      option('wet', '深色土壤，有水珠', '💧', '#83a8b4', 'wet'),
      option('dry', '浅色土壤，有干纹', '☀️', '#c79768', 'dry'),
      option('empty-pot', '空盆，里面没有土', '▧', '#ae9ab4', 'pot'),
    ], 'dry'),
  ]),
  compare: step('Measure both plants. Which one is taller?', '量一量这两株植物。哪一株更高？', '先用尺子量一量，再选出更高的一株。', 'lab', [
    select([notebook, ruler, jar], 'ruler'),
    select([
      option('plant-short', '左边的植物（8 厘米）', '🌱', '#82a97c', 'short'),
      option('plant-tall', '中间的植物（16 厘米）', '🌿', '#82a97c', 'tall'),
      option('plant-equal', '两株一样高', '＝', '#a7a9b9', 'notebook'),
    ], 'plant-tall'),
  ]),
  record: step('Record the result in the notebook.', '把结果记在笔记本上。', '把观察结果记到记录本里。', 'lab', [
    select([ruler, jar, notebook], 'notebook'),
  ]),
  explain: step('Why did you water the plant? Choose the best reason.', '你为什么给植物浇水？选出最合适的理由。', '想一想，需要浇水的线索来自哪里？', 'lab', [
    select([
      option('wet-reason', 'The soil was already wet.', '💧', '#a7bac2', 'wet'),
      option('dry-reason', 'The soil was dry.', '☀️', '#c79768', 'dry'),
      option('bowl-reason', 'The bowl was full.', '🥣', '#e1b86d', 'bowl'),
    ], 'dry-reason'),
  ]),
  'transfer-water': step('The soil in the blue pot is dry. Water the plant in the blue pot.', '蓝色花盆里的土干了。给蓝色花盆里的植物浇水。', '找一找，哪盆植物的花盆是蓝色？', 'balcony', [
    select([
      option('rose-pot', '红色花盆', '🔴', '#c67679', 'pot'),
      option('mint-pot', '绿色花盆', '🟢', '#77a68b', 'pot'),
      option('blue-pot', '蓝色花盆', '🔵', '#5e8fc2', 'pot'),
    ], 'blue-pot'),
  ]),
  'transfer-put': step('Put the ripe strawberries on the plate.', '把熟透的草莓放到盘子上。', '找盘子，把成熟的草莓放在上面。', 'balcony', [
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

export function roomLessonExpired(state,now=Date.now()) {
  return state.startedAt < now - 90 * 86_400_000;
}

// An attempt owns its layout. A repeated load never moves an answer, but
// practice on later attempts must not be solvable by its screen position.
function orderChoices(stage, state, index) {
  if (stage.correct === 'tall' || stage.correct === 'plant-tall') return stage;
  let seed = (state.stepIndex + 1) * 37 + index;
  for (const c of state.attemptId) seed = (Math.imul(seed, 33) + c.charCodeAt(0)) >>> 0;
  const choices = [...stage.choices];
  for (let i=choices.length-1; i>0; i--) {
    const j=seed % (i+1);
    [choices[i],choices[j]]=[choices[j],choices[i]];
    seed=Math.floor(seed/(i+1));
  }
  return {...stage,choices};
}

export function currentRoomLessonStep(state) {
  const stepId = ROOM_LESSONS[state.activity]?.steps[state.stepIndex];
  if (!stepId) return null;
  const current = ROOM_LESSON_STEPS[stepId];
  if (state.activity === 'garden-junior-transfer' && stepId === 'record') {
    return { stepId, ...current, scene: 'balcony', stages: [orderChoices(select([notebook, jar, ruler], 'notebook'),state,0)] };
  }
  return { stepId, ...current, stages: current.stages.map((stage,index)=>orderChoices(stage,state,index)) };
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
