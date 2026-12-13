import { computed, ref } from '@client/utils/reactivity';
import { fetchLearnedWords } from '@client/api';
import { errorMessage } from '@client/utils/format';
import { capturePracticeProfile, practiceProfileIsCurrent } from './practice-storage';
import { bookLabel, isStudyBook, matchesBook } from './learning-copy';
import type { Textbook, TodayTask, UnitView, Word } from '../contracts/api';

export type HubPanel = 'learned' | 'dictation' | 'tiles' | 'unitTest' | 'units';
export type HubQuery = { mode: 'normal' | 'review'; focus?: HubPanel | 'mistakes'; unitId?: string; group?: string };
export type HubProps = {
  plan: TodayTask; books: Textbook[]; mistakes?: number;
  status: 'loading' | 'ready' | 'failed';
};

export function useLearningHub(props: HubProps, start: (query: HubQuery) => void) {
  const profile = capturePracticeProfile();
  const active = ref<HubPanel>();
  const bookId = ref('');
  const unitId = ref('');
  const group = ref(0);
  const search = ref('');
  const words = ref<Word[]>([]);
  const error = ref('');
  const loading = ref(false);
  const cover = ref(false);
  const revealed = ref<string[]>([]);
  let serial = 0;

  const learned = (unit: UnitView) => unit.learnedCount ?? 0;
  const ready = (unit: UnitView) => !!unit.unitTest || (unit.wordCount > 0 && learned(unit) >= unit.wordCount);
  const drill = computed(() => !!active.value && active.value !== 'unitTest' && active.value !== 'units');
  const allUnits = computed(() => props.books.flatMap(item => item.units));
  const total = computed(() => allUnits.value.reduce((sum, unit) => sum + learned(unit), 0));
  const lastTest = computed(() => allUnits.value.find(unit => unit.unitTest?.status === 'done'));
  const availableTests = computed(() => allUnits.value.filter(unit => ready(unit) && unit.unitTest?.status !== 'done').length);
  const actions = computed(() => [
    { id: 'learned' as const, name: '复习学过的单词', note: props.plan.reviewDue
      ? '今天到期 ' + props.plan.reviewDue + ' 词' : total.value ? '已学 ' + total.value + ' 词' : '按单元回顾' },
    { id: 'dictation' as const, name: '单词听写', note: '听发音，写单词' },
    { id: 'tiles' as const, name: '听音拼词', note: '点字母，拼单词' },
    { id: 'unitTest' as const, name: '单元测试', note: availableTests.value ? availableTests.value + ' 个单元可测' : lastTest.value ? '回看测试成绩' : '每个单元一次' },
  ]);
  const title = computed(() => actions.value.find(item => item.id === active.value)?.name || '按单元选词');
  const books = computed(() => props.books.filter(book =>
    (active.value !== 'unitTest' || isStudyBook(book, props.plan.textbook?.id) || book.units.some(unit => learned(unit) || unit.unitTest)) &&
    (!drill.value || book.units.some(unit => learned(unit))) &&
    (active.value !== 'units' || (isStudyBook(book, props.plan.textbook?.id) && matchesBook(book, search.value)))));
  const book = computed(() => books.value.find(entry => entry.id === bookId.value)
    ?? books.value.find(entry => entry.id === props.plan.textbook?.id) ?? books.value[0]);
  const units = computed(() => {
    const available = book.value?.units ?? [];
    const q = search.value.trim().toLowerCase();
    const matched = active.value === 'units' && q ? available.filter(entry => entry.title.toLowerCase().includes(q)) : [];
    return matched.length ? matched : available.filter(unit => drill.value ? learned(unit) > 0 : unit.wordCount > 0 || !!unit.unitTest);
  });
  function testTarget(menu: UnitView[]) {
    return menu.find(item => item.unitTest?.status === 'started')
      ?? menu.find(item => ready(item) && !item.unitTest)
      ?? menu.filter(item => item.unitTest?.status === 'done').sort((a, b) => {
        const day = (item: UnitView) => item.unitTest?.status === 'done' ? item.unitTest.day : '';
        return day(b).localeCompare(day(a)) || b.order - a.order;
      })[0];
  }
  const unit = computed(() => units.value.find(item => item.id === unitId.value) ??
    (active.value === 'unitTest' ? testTarget(units.value) : undefined) ??
    units.value.find(item => item.id === props.plan.unit?.id) ?? units.value[0]);
  const bookIndex = computed(() => Math.max(0, books.value.findIndex(item => item.id === book.value?.id)));
  const unitIndex = computed(() => Math.max(0, units.value.findIndex(item => item.id === unit.value?.id)));
  const bookLabels = computed(() => books.value.map(item => bookLabel(item)));
  const unitLabels = computed(() => units.value.map(entry => entry.title + ' · 已学 ' + learned(entry) + '/' + entry.wordCount +
      (entry.unitTest?.status === 'done' ? ' · 已测试' : entry.unitTest ? ' · 继续测试' : '')));
  const batch = computed(() => words.value.slice(group.value * 20, (group.value + 1) * 20));
  const groupLabels = computed(() => Array.from({ length: Math.ceil(words.value.length / 20) },
    (_, i) => '第 ' + (20 * i + 1) + '–' + Math.min(20 * (i + 1), words.value.length) + ' 词'));
  const remaining = computed(() => Math.max(0, (unit.value?.wordCount ?? 0) - (unit.value?.learnedCount ?? 0)));
  const nextCount = computed(() => Math.min(remaining.value, props.plan.newRemaining ?? props.plan.dailyLimit));
  const test = computed(() => unit.value?.unitTest);
  const canTest = computed(() => !!unit.value && ready(unit.value));
  const testLabel = computed(() => test.value?.status === 'done' ? '查看测试成绩'
    : test.value?.status === 'started' ? '继续单元测试' : '开始单元测试');
  const due = computed(() => props.plan.reviewDue ?? 0);
  const wrong = computed(() => Math.min(40, props.mistakes ?? 0, props.plan.reviewRemaining ?? 40));
  const reviewLeft = computed(() => props.plan.reviewRemaining ?? 40);
  function valid() {
    return profile.childId === props.plan.child?.id && practiceProfileIsCurrent(profile);
  }
  function show(panel: HubPanel, id = '') {
    const target = id && props.books.find(item => item.units.some(unit => unit.id === id));
    const keep = !id && book.value && active.value && active.value !== 'units' && panel !== 'units';
    const ordered = props.books.slice().sort((a, b) =>
      Number(b.id === props.plan.textbook?.id) - Number(a.id === props.plan.textbook?.id));
    const next = panel === 'unitTest' && !id && !keep ? testTarget(ordered.flatMap(item => item.units)) : undefined;
    const preferred = next && ordered.find(item => item.units.includes(next));
    bookId.value = target ? target.id : keep ? book.value?.id || '' : preferred?.id || '';
    unitId.value = id || next?.id || (keep ? unit.value?.id || '' : '');
    search.value = '';
    active.value = panel;
  }
  function pickBook(index: number) { bookId.value = books.value[index]?.id || ''; unitId.value = ''; }
  function pickUnit(index: number) { unitId.value = units.value[index]?.id || ''; }
  function pickGroup(index: number) { group.value = index; revealed.value = []; }
  function flip(id: string) {
    if (!cover.value) return;
    revealed.value = revealed.value.includes(id) ? revealed.value.filter(item => item !== id) : revealed.value.concat(id);
  }
  function clear() {
    serial++;
    words.value = []; error.value = ''; loading.value = false;
    group.value = 0; cover.value = false; revealed.value = [];
  }
  async function load() {
    clear();
    const id = unit.value?.id;
    if (!id || !drill.value || !valid()) return;
    const request = serial;
    loading.value = true;
    try {
      const result = await fetchLearnedWords(id);
      if (request === serial && valid() && id === unit.value?.id && profile.childId === result.childId) {
        words.value = result.items;
      }
    } catch (cause) {
      if (request === serial && valid()) error.value = errorMessage(cause);
    } finally { if (request === serial) loading.value = false; }
  }
  function launch(kind: HubPanel | 'due' | 'mistakes') {
    if (!valid()) return;
    if (kind === 'due' || kind === 'mistakes') {
      if (kind === 'due' ? due.value : wrong.value) start({ mode: 'review', focus: kind === 'due' ? undefined : 'mistakes' });
      return;
    }
    const id = unit.value?.id;
    if (!id) return;
    if (kind === 'units') {
      if (nextCount.value) start({ mode: 'normal', focus: 'units', unitId: id });
    } else if (kind === 'unitTest') {
      if (canTest.value) start({ mode: 'normal', focus: 'unitTest', unitId: id });
    } else if (batch.value.length && active.value === kind && !loading.value) {
      start({ mode: 'review', focus: kind, unitId: id, group: group.value ? String(group.value) : undefined });
    }
  }
  return { active, title, actions, book, unit, bookIndex, unitIndex, bookLabels, unitLabels,
    search, group, groupLabels, remaining, nextCount, test, canTest, testLabel, due, wrong,
    reviewLeft, batch, error, loading, cover, revealed, show, pickBook, pickUnit, pickGroup,
    flip, load, clear, launch };
}
