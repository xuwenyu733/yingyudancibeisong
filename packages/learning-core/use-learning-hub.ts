import { computed, ref } from '@client/utils/reactivity';
import { fetchLearnedWords } from '@client/api';
import { playWordAudio, prepareWordAudio } from '@client/utils/audio';
import type { VoiceStatus } from './browser-audio';
import { treasureRound } from './practice-choices';
import { exampleSegments } from './learning-drills';
import { studyDay } from './study-day';
import { errorMessage } from '@client/utils/format';
import { voiceStorageStats } from './browser-audio';
import { capturePracticeProfile, practiceProfileIsCurrent, rememberWordSelection, type PracticeReturn } from './practice-storage';
import { bookLabel, isStudyBook, matchesBook, matchesUnit, voicePackLabel, canRetryVoicePack } from './learning-copy';
import type { Textbook, TodayTask, UnitView, Word } from '../contracts/api';

export type HubPanel = 'learned' | 'dictation' | 'tiles' | 'unitTest' | 'units';
export type HubQuery = { mode: 'normal' | 'review'; focus?: HubPanel | 'mistakes'; unitId?: string; group?: string; selection?:string };
export type HubProps = {
  plan: TodayTask; books: Textbook[]; mistakes?: number;
  drafts?: readonly PracticeReturn[];
  status: 'loading' | 'ready' | 'failed';
};

export function useLearningHub(props: HubProps, start: (query: HubQuery) => void, resume: (draft: PracticeReturn) => void) {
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
  const reverse = ref(false);
  const voice = ref('');
  const slowCards = ref(false);
  const cardAudioAvailable = computed(() => batch.value.some(item => item.audioUrl || item.exampleAudioUrl));
  function toggleCardSpeed() {
    stopCardVoice();
    slowCards.value = !slowCards.value;
  }
  const feedback = ref('');
  const feedbackFor = ref('');
  const exampleId = ref('');
  let silence: (() => void) | undefined;
  let audioSequence = 0;
  function stopCardVoice() {
    ++audioSequence;
    silence?.();
    silence = undefined;
    voice.value = feedback.value = feedbackFor.value = '';
  }
  function toggleCover(english: boolean) {
    stopCardVoice();
    missingOpen.value=false;
    exampleId.value = '';
    const reset = cover.value && reverse.value === english;
    cover.value = !reset;
    reverse.value = !reset && english;
    revealed.value = [];
  }
  function hidden(id: string) {
    return cover.value && !revealed.value.includes(id);
  }
  function toggleExample(item: Word) {
    if (!valid() || active.value !== 'learned' || trail.value.length || !item.example ||
        hidden(item.id) || !batch.value.some(w => w.id === item.id)) return;
    stopCardVoice();
    exampleId.value = exampleId.value === item.id ? '' : item.id;
  }
  function cardSound(item: Word, example = false) {
    const audioUrl = example ? item.exampleAudioUrl : item.audioUrl;
    if (example && (!item.example || hidden(item.id) ||
      (trail.value.length ? !found.value || target.value?.id !== item.id : exampleId.value !== item.id))) return;
    if (!valid() || active.value !== 'learned' || !audioUrl || !batch.value.some(w => w.id === item.id)) return;
    if (reverse.value && hidden(item.id)) return;
    stopCardVoice();
    const run = audioSequence;
    voice.value = example ? 'example:' + item.id : item.id;
    const clip = example ? { ...item, spelling:item.example, audioUrl, phonetic:'' } : item;
    const notice = (message: string) => {
      if (run !== audioSequence || !valid()) return;
      voice.value = '';
      feedbackFor.value = item.id;
      feedback.value = message;
    };
    silence = playWordAudio(clip, () => notice(example ? '例句暂时播不了，可以先看文字。' : '暂时播不了，稍后可以再听。'), () => {
      if (run === audioSequence && valid()) voice.value = '';
    }, slowCards.value && !trail.value.length ? 0.8 : 1,
      () => notice('设备暂不支持慢速，正在用原速播放。'),
      () => notice(example ? '例句播放被打断，请再点一次「听例句」。' : '播放被打断，可以再听一次。'));
  }
  function cardDue(item: Word) {
    if (!item.nextReviewAt) return '';
    const at = Date.parse(item.nextReviewAt);
    if (!Number.isFinite(at)) return '';
    const date = studyDay(at);
    const today = props.plan.day || studyDay();
    if(date===today && at>Date.now()){
      const shanghai=new Date(at+8*3600000);
      const two=(n:number)=>String(n).padStart(2,'0');
      return '今日计划 · 北京时间 '+two(shanghai.getUTCHours())+':'+two(shanghai.getUTCMinutes())+' 满间隔，可提前练';
    }
    if (date <= today) return '今天可复习';
    return Number(date.slice(5,7)) + ' 月 ' + Number(date.slice(8)) + ' 日复习';
  }
  const revealed = ref<string[]>([]);
  let serial = 0;

  const learned = (unit: UnitView) => unit.learnedCount ?? 0;
  const ready = (unit: UnitView) => !!unit.unitTest || (unit.wordCount > 0 && learned(unit) >= unit.wordCount);
  const drill = computed(() => !!active.value && active.value !== 'unitTest' && active.value !== 'units');
  const allUnits = computed(() => props.books.flatMap(item => item.units));
  const total = computed(() => allUnits.value.reduce((sum, unit) => sum + learned(unit), 0));
  const lastTest = computed(() => allUnits.value.find(unit => unit.unitTest?.status === 'done'));
  const unfinishedTests = computed(()=>allUnits.value.filter(item=>item.unitTest?.status==='started').length);
  const availableTests = computed(() => allUnits.value.filter(unit => ready(unit) && unit.unitTest?.status !== 'done').length);
  const actions = computed(() => [
    { id: 'learned' as const, name: '复习学过的单词', note: props.plan.reviewDue
      ? (props.plan.reviewBacklog ? '今天安排 ' : '今天到期 ') + props.plan.reviewDue + ' 词' : total.value ? '已学 ' + total.value + ' 词' : '按单元回顾' },
    { id: 'dictation' as const, name: '单词听写', note: '听发音，写单词' },
    { id: 'tiles' as const, name: '听音拼词', note: '点字母，拼单词' },
    { id: 'unitTest' as const, name: '单元测试', note: unfinishedTests.value ? unfinishedTests.value+' 份待交卷' : availableTests.value ? availableTests.value + ' 个单元可测' : lastTest.value ? '回看测试成绩' : '每个单元一次' },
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
    const matched = active.value === 'units' && q ? available.filter(entry => matchesUnit(entry.title,q)) : [];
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
  // A learner may open these cards on another device or long after the
  // original practice clips were evicted. Only prepare the visible batch.
  const cardPack = ref<VoiceStatus>();
  // Keep the current session's selection out of URLs and learner history.
  const lookup=ref(''),selectedIds=ref<string[]>([]),pickNotice=ref('')
  function searchForm(value:string){
    return value.normalize('NFKC').trim().replace(/\s+/g,' ').replace(/[’‘]/g,"'").replace(/[‐‑–]/g,'-').toLowerCase()
  }
  const matches=computed(()=>{
    const query=searchForm(lookup.value)
    if(!query)return [];
    const hits=words.value.flatMap((item,index)=>{
      const spelling=searchForm(item.spelling),meaning=searchForm(item.meaning);
      const rank=spelling===query||meaning===query ? 0 : spelling.startsWith(query)||meaning.startsWith(query)?1:2;
      return spelling.includes(query)||meaning.includes(query)?[{item,index,rank}]:[];
    });
    return hits.sort((a,b)=>a.rank-b.rank||a.index-b.index);
  })
  const chosen=computed(()=>words.value.filter(item=>selectedIds.value.includes(item.id)))
  const picking=ref(false),previousSelection=ref<string[]>([]);
  const selectedCards=computed(()=>words.value.flatMap((item,index)=>
    selectedIds.value.includes(item.id)?[{item,index}]:[]));
  function clearSelected(){
    if(!valid()||!selectedIds.value.length)return;
    previousSelection.value=selectedIds.value;
    selectedIds.value=[];picking.value=false;pickNotice.value='';
  }
  function undoSelection(){
    if(!valid()||selectedIds.value.length||!previousSelection.value.length)return;
    selectedIds.value=previousSelection.value;
    previousSelection.value=[];picking.value=true;
  }
  function locate(index:number){
    if(!Number.isInteger(index)||index<0||index>=words.value.length)return
    pickGroup(Math.floor(index/20)); lookup.value=''
    located.value=words.value[index].id
  }
  const located=ref('')
  function selectWord(id:string){
    if(!valid()||!words.value.some(x=>x.id===id))return
    previousSelection.value=[];
    pickNotice.value=''
    if(selectedIds.value.includes(id)){
      selectedIds.value=selectedIds.value.filter(key=>key!==id);
      if(!selectedIds.value.length)picking.value=false;
      return;
    }
    if(selectedIds.value.length>=20){pickNotice.value='一次最多选 20 个词，可先练已选的词。';return}
    selectedIds.value=[...selectedIds.value,id]
  }
  function selectedReview(){
    if(!valid()||!chosen.value.length)return
    try{stopCardVoice();start({mode:'review',selection:rememberWordSelection(chosen.value.map(v=>v.id))})}
    catch{pickNotice.value='选词暂未保存，请确认档案和设备可用空间。'}
  }
  const missingOpen=ref(false);
  const absent=computed(()=>{
    // The download status must not reveal a covered card's spelling.
    if (cover.value && reverse.value) return [];
    const missing=cardPack.value?.missing||[]
    return batch.value.flatMap(w=>{
      const parts=[w.audioUrl&&missing.includes(w.audioUrl)?'发音':'',w.exampleAudioUrl&&missing.includes(w.exampleAudioUrl)?'例句':''].filter(Boolean);
      return parts.length?[w.spelling+' · '+parts.join('和')]:[];
    });
  })
  const cacheNote=ref('')
  async function showStorage(){
    if(!valid())return
    cacheNote.value='正在核对…'
    try{const stats=await voiceStorageStats();if(valid())cacheNote.value='本机录音去重后 '+stats.distinct+' 段，缓存约 '+(stats.bytes/1048576).toFixed(1)+' MB。'}
    catch{cacheNote.value='本机未提供录音占用信息。'}
  }
  let activeUnit='',oldCount=0,priorGroup=0
  const cardsNotice=ref(''),retryCards=ref(false);
  let checkingCards=false;
  const excluded=ref<string[]>([]),lastMissed=ref<Word[]>([])
  type Round={trail:Word[];choices:Word[];missed:string[];collected:number;found:boolean;clue:string;excluded:string[];last:Word[]}
  let savedRound:Round|undefined
  function suspendTrail(){
    if(trail.value.length)savedRound={trail:trail.value,choices:choices.value,missed:missed.value,collected:collected.value,found:found.value,clue:clue.value,excluded:excluded.value,last:lastMissed.value}
    endTrail()
  }
  function resumeTrail(){
    if(!savedRound)return
    trail.value=savedRound.trail;choices.value=savedRound.choices;missed.value=savedRound.missed
    collected.value=savedRound.collected;found.value=savedRound.found;clue.value=savedRound.clue
    excluded.value=savedRound.excluded;lastMissed.value=savedRound.last
    savedRound=undefined
  }

  const packLabel = computed(() => voicePackLabel(cardPack.value, !!feedback.value));
  const packRetry = computed(() => canRetryVoicePack(cardPack.value));
  let stopPack: (() => void) | undefined;
  let packSequence = 0;
  function cancelPack() {
    missingOpen.value=false;
    ++packSequence;
    stopPack?.();
    stopPack = undefined;
    cardPack.value = undefined;
  }
  function prepareCards(manual = false) {
    cancelPack();
    if (active.value !== 'learned' || !valid() || !batch.value.length) return;
    const run = packSequence;
    stopPack = prepareWordAudio(batch.value, status => {
      if (run === packSequence && valid() && active.value === 'learned') cardPack.value = status;
    }, manual);
  }
  function reconnectCards() {
    if (cardPack.value?.state === 'offline' || cardPack.value?.state === 'partial') prepareCards();
    if(retryCards.value)void recheckCards();
  }
  // A corrected entry can keep the same ID and the same unit count. A menu
  // count alone is not enough to decide if cached forms are still current.
  async function recheckCards(){
    if(checkingCards || loading.value || !activeUnit || !valid() || !drill.value || !words.value.length)return;
    const id=activeUnit,version=serial;
    const current=()=>version===serial && id===activeUnit && id===unit.value?.id && valid() && drill.value;
    checkingCards=true;
    try{
      const result=await fetchLearnedWords(id);
      if(!current())return;
      if(result.childId!==profile.childId || !Array.isArray(result.items))throw Error();
      const fresh=result.items;
      const same=(w:Word,i:number)=>{
        const old=words.value[i];
        return old && old.id===w.id && old.spelling===w.spelling && old.meaning===w.meaning &&
          old.phonetic===w.phonetic && old.audioUrl===w.audioUrl && old.example===w.example &&
          old.exampleZh===w.exampleZh && old.exampleAudioUrl===w.exampleAudioUrl &&
          old.usageCue===w.usageCue && old.recordingPhonetic===w.recordingPhonetic &&
          old.exampleForm?.phrase===w.exampleForm?.phrase && old.exampleForm?.note===w.exampleForm?.note;
      };
      if(retryCards.value)cardsNotice.value='';
      retryCards.value=false;
      if(fresh.length===words.value.length && fresh.every(same)){
        words.value=fresh;
        return;
      }
      const previous=new Map(words.value.map(w=>[w.id,w]));
      const keep=new Set(fresh.filter(w=>{
        const old=previous.get(w.id);
        return old?.spelling===w.spelling && old.meaning===w.meaning;
      }).map(w=>w.id));
      const kept=selectedIds.value.filter(key=>keep.has(key));
      previousSelection.value=previousSelection.value.filter(key=>keep.has(key));
      if(!kept.length)picking.value=false;
      const removed=selectedIds.value.length-kept.length;
      const anchor=batch.value[0]?.id;
      const at=fresh.findIndex(w=>w.id===anchor);
      const hadGame=!!trail.value.length;
      endTrail(); savedRound=undefined; lastMissed.value=[];
      selectedIds.value=kept;pickNotice.value=located.value='';
      revealed.value=[];words.value=fresh;
      group.value=at<0?Math.min(group.value,Math.max(0,Math.ceil(fresh.length/20)-1)):Math.floor(at/20);
      cardsNotice.value='词卡已更新。'+(removed?'已移除 '+removed+' 个不再适用的选词。':'')+
        (hadGame?'题目有变化，已回到词卡。':'');
      prepareCards();
    }catch{
      if(current()){
        retryCards.value=true;
        cardsNotice.value='暂时无法核对最新词卡，显示上次的内容。';
      }
    }finally{if(version===serial)checkingCards=false;}
  }
  const groupLabels = computed(() => Array.from({ length: Math.ceil(words.value.length / 20) },
    (_, i) => '第 ' + (20 * i + 1) + '–' + Math.min(20 * (i + 1), words.value.length) + ' 词'));
  const remaining = computed(() => Math.max(0, (unit.value?.wordCount ?? 0) - (unit.value?.learnedCount ?? 0)));
  const batchLimit = computed(() => {
    const grade = props.plan.child?.grade ?? 3;
    return grade <= 2 ? 5 : grade <= 6 ? 8 : 10;
  });
  const nextCount = computed(() => Math.min(remaining.value, props.plan.newRemaining ?? props.plan.dailyLimit, batchLimit.value));
  const test = computed(() => unit.value?.unitTest);
  const testJumps = computed(()=>{
    if (active.value!=='unitTest')return [];
    const list=books.value.flatMap(item=>item.units);
    return [
      {label:'待交卷',items:list.filter(item=>item.unitTest?.status==='started')},
      {label:'可开卷',items:list.filter(item=>ready(item)&&!item.unitTest)},
      {label:'已交卷',items:list.filter(item=>item.unitTest?.status==='done')},
    ].flatMap(({label,items})=>{
      if(!items.length)return [];
      const current=items.findIndex(item=>item.id===unit.value?.id);
      const selected=current>=0;
      const next=items[(current+1)%items.length];
      return [{
        label,selected,next:next.id,disabled:selected && items.length===1,
        count:selected && items.length>1 ? (current+1)+'/'+items.length : String(items.length),
        hint:selected && items.length===1?'当前单元'+label:label+'，定位到'+next.title+'，不会自动开卷',
      }];
    });
  });
  const canTest = computed(() => !!unit.value && ready(unit.value));
  const testLabel = computed(() => test.value?.status === 'done' ? '查看测试成绩'
    : test.value?.status === 'started' ? '继续单元测试' : '开始单元测试');
  const due = computed(() => props.plan.reviewDue ?? 0);
  const wrong = computed(() => props.mistakes ?? 0);
  // Opening a review resumes its exact saved route before requesting a new packet.
  // The current queue may now have different words or even be empty.
  function reviewDraft(focus?: HubQuery['focus'], unitId?: string, groupId?: string) {
    return props.drafts?.find(({query}) => query.mode === 'review' && query.focus === focus &&
      query.unitId === unitId && query.group === groupId &&
      !query.course && !query.retestDraft && !query.alternate);
  }
  function resumeText(entry: PracticeReturn, name: string) {
    if (entry.waiting) return '查看上次' + name + '的提交状态';
    return '继续上次' + name + (entry.retry ? ' · 加练' : ' · 第 ' + entry.position + ' / ' + entry.total + ' 题');
  }
  const dueDraft = computed(() => reviewDraft());
  const wrongDraft = computed(() => reviewDraft('mistakes'));
  const dueLabel = computed(() => dueDraft.value ? resumeText(dueDraft.value, '到期复习') : due.value > batchLimit.value
    ? '今天到期 ' + due.value + ' 词，先复习 ' + batchLimit.value + ' 词'
    : due.value ? '复习今天到期的 ' + due.value + ' 词' : '');
  const wrongLabel = computed(() => wrongDraft.value ? resumeText(wrongDraft.value, '错词专练') : wrong.value > 20
    ? '只练错词 · 先练 20 词（共 ' + wrong.value + ' 词）'
    : wrong.value ? '只练错词（' + wrong.value + ' 词）' : '');
  const unitDraft = computed(() => drill.value && unit.value
    ? reviewDraft(active.value, unit.value.id, group.value ? String(group.value) : undefined) : undefined);
  const drillLabel = computed(() => {
    const name = active.value === 'learned' ? '复习' : active.value === 'dictation' ? '听写' : '拼词';
    return unitDraft.value ? resumeText(unitDraft.value, name) : '开始' + name + ' · ' + batch.value.length + ' 个词';
  });
  const reviewLeft = computed(() => props.plan.reviewRemaining ?? 40);
  // A local practice game: no extra attempt, score or changes to the study plan.
  const trail = ref<Word[]>([]);
  const choices = ref<Word[]>([]);
  const collected = ref(0);
  const missed = ref<string[]>([]);
  const found = ref(false);
  const clue = ref('');
  const target = computed(() => trail.value[collected.value]);
  function shuffled(items: Word[]) {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }
  const eligible = computed(() => treasureRound(batch.value));
  const exampleParts = computed(() => {
    const item = trail.value.length ? (found.value ? target.value : undefined)
      : batch.value.find(w => w.id === exampleId.value && !hidden(w.id));
    return item?.example ? exampleSegments(item.example, item.spelling, item.exampleForm?.phrase) : [];
  });
  function endTrail() {
    stopCardVoice();
    exampleId.value = '';
    excluded.value=[];
    trail.value = []; choices.value = []; missed.value = [];
    collected.value = 0; found.value = false; clue.value = '';
  }
  function startTrail(retry = false) {
    if (!valid() || active.value !== 'learned' || eligible.value.length < 2) return;
    // On a retry retain the original distractors. A new random round
    // could exclude a missed word in favour of a synonym.
    lastMissed.value=retry?trail.value.filter(w=>missed.value.includes(w.id)):[];
    const pool = retry ? choices.value.slice() : treasureRound(shuffled(batch.value));
    const repeat = retry ? trail.value.filter(item => missed.value.includes(item.id)) : [];
    if (retry && !repeat.length) return;
    endTrail();
    cover.value = reverse.value = false;
    revealed.value = [];
    trail.value = retry ? shuffled(repeat) : pool.slice(0, 4);
    choices.value = shuffled(pool);
  }
  function chooseMeaning(item: Word) {
    const current = target.value;
    if (!valid() || !current || found.value || !choices.value.some(w => w.id === item.id)) return;
    if (current.id !== item.id) {
      if(!excluded.value.includes(item.id))excluded.value=[...excluded.value,item.id];
      if (!missed.value.includes(current.id)) missed.value.push(current.id);
      clue.value = '“' + item.meaning + '”是 ' + item.spelling + ' 的意思，再找找看。';
      return;
    }
    found.value = true;
    clue.value = '找到啦！' + current.spelling + ' · ' + current.meaning;
  }
  function nextTreasure() {
    if (!valid() || !found.value || !target.value) return;
    stopCardVoice();
    found.value = false; clue.value = ''; collected.value++;
    excluded.value=[];
    // Keep original targets for the retry, but add a fresh distractor
    // on the last pick so eliminating earlier cards is no longer enough.
    if(collected.value===trail.value.length-1 && target.value && choices.value.length<5) {
      const unseen=shuffled(batch.value).find(other=>!choices.value.some(w=>w.id===other.id) &&
        choices.value.every(w=>treasureRound([w,other]).length===2));
      if(unseen)choices.value=[...choices.value,unseen];
    }
    choices.value = shuffled(choices.value);
  }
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
  function pickGroup(index: number) { savedRound=undefined;located.value='';endTrail(); group.value = index; revealed.value = []; prepareCards(); }
  function flip(id: string) {
    if (!cover.value || !valid()) return;
    stopCardVoice();
    exampleId.value = '';
    revealed.value = revealed.value.includes(id) ? revealed.value.filter(item => item !== id) : revealed.value.concat(id);
  }
  function clear() {
    cancelPack();
    endTrail();
    cardsNotice.value='';retryCards.value=checkingCards=false;
    picking.value=false;previousSelection.value=[];
    reverse.value = false;
    serial++;
    words.value = []; error.value = ''; loading.value = false;
    group.value = 0; cover.value = false; revealed.value = [];
  }
  async function load() {
    const id=unit.value?.id
    const count=unit.value?.learnedCount??0
    if(id && valid() && drill.value && id===activeUnit && oldCount===count && words.value.length){
      suspendTrail()
      cancelPack()
      revealed.value=[];cover.value=reverse.value=false
      if(active.value==='learned')resumeTrail()
      prepareCards()
      return
    }
    priorGroup=group.value
    const same=activeUnit===id
    clear()
    activeUnit=id||''
    oldCount=count
    selectedIds.value=[];lookup.value=pickNotice.value=located.value=cacheNote.value=''
    savedRound=undefined
    if (!id || !drill.value || !valid()) return;
    const request = serial;
    loading.value = true;
    try {
      const result = await fetchLearnedWords(id);
      if (request !== serial || !valid() || id !== unit.value?.id) return;
      if (profile.childId !== result.childId || !Array.isArray(result.items)) {
        error.value = '还没读到当前档案的词卡，请重试。';
        return;
      }
      words.value = result.items;
      if(same)group.value=Math.min(priorGroup,Math.max(0,Math.ceil(words.value.length/20)-1));
      prepareCards();
    } catch (cause) {
      if (request === serial && valid()) error.value = errorMessage(cause);
    } finally { if (request === serial) loading.value = false; }
  }
  function launch(kind: HubPanel | 'due' | 'mistakes') {
    if (!valid()) return;
    stopCardVoice();
    cancelPack();
    if (kind === 'due' || kind === 'mistakes') {
      const previous = kind === 'due' ? dueDraft.value : wrongDraft.value;
      if (previous) return resume(previous);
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
      if (unitDraft.value) return resume(unitDraft.value);
      start({ mode: 'review', focus: kind, unitId: id, group: group.value ? String(group.value) : undefined });
    }
  }
  return { missingOpen,picking,previousSelection,selectedCards,clearSelected,undoSelection,lookup,matches,chosen,located,selectWord,locate,selectedReview,pickNotice,excluded,lastMissed,absent,showStorage,cacheNote,cardPack, packLabel, packRetry, prepareCards, reconnectCards, cardsNotice,retryCards,recheckCards, active, title, actions, book, unit, bookIndex, unitIndex, bookLabels, unitLabels,
    search, group, groupLabels, remaining, nextCount, test, canTest, testLabel, testJumps, due, wrong, dueLabel, wrongLabel,
    dueDraft, wrongDraft, unitDraft, drillLabel,
    reviewLeft, batch, error, loading, cover, revealed, show, pickBook, pickUnit, pickGroup,
    flip, load, clear, launch, reverse, toggleCover, hidden, cardDue, cardSound, voice, feedback, stopCardVoice,
    slowCards, cardAudioAvailable, toggleCardSpeed,
    exampleId, exampleParts, toggleExample, feedbackFor,
    eligible, trail, target, choices, collected, missed, found, clue, startTrail, endTrail, chooseMeaning, nextTreasure };
}
