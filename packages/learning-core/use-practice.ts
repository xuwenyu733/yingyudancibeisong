import { alternateFormHint } from './sense-review';
import { createPracticeTimer, practiceSeconds } from './practice-time';
import { contextTarget, practiceProgress, exampleSegments, formatTileAnswer, letterBank, scheduleRecheck } from './learning-drills';
import { completePictures, pictureFor, choiceContrast, dictationCue, practiceChoices, soundContrast } from './practice-choices';
import { listeningDifference } from './spelling-feedback';
import { computed, ref } from '@client/utils/reactivity';
import { startPractice, fetchToday } from '@client/api';
import { isSettlementConflict, submitPracticeOnce } from './practice-submission';
import type { PracticeExercise, SessionResult } from '../contracts/api';
import { beforeSubmit, hasPendingCheckpoint, latestPractice, refreshContinuity, syncConflict, syncDraft, type SyncStatus } from './continuity';
import { capturePracticeProfile, familyDeviceSession, forgetPractice, forgetPreparedLesson, practiceProfileIsCurrent, practiceVersion, readPreparedLesson, readPractice, readPracticeRecap, rememberPracticeChild, rememberPracticeRecap, holdResultForPage, resultOnlyOnPage, requirePracticeProfile, selectedPracticeChild, writePractice, type PracticeDraft } from './practice-storage';
import { learningSessionIsCurrent } from './learning-session';
import { coursePracticeRequest, courseTrackSuffix, decorateCoursePacket, loadCourseCatalog, type CourseId } from '@client/utils/course-packs';
import { testReceipt, matchesPracticeSpelling, spellingFeedback, practiceEvidence, practiceRecap, type CorrectionSupport, type PracticeRecap } from './practice-recap';
import type { VoiceStatus } from './browser-audio';
import { voicePackLabel, canRetryVoicePack } from './learning-copy';
import { playWordAudio, prepareWordAudio } from '@client/utils/audio';
import { errorMessage } from '@client/utils/format';

type PracticeRequest = Parameters<typeof startPractice>[0] & { alternate?:string };
const captions: Record<PracticeExercise, string> = { dictation: '听发音，写出单词', tiles: '听发音，按顺序点字母', read: '看单词，选中文', listen: '听发音，选中文', spell: '看中文，选正确拼写', write: '看提示，写出英文', context: '读句子，填入合适的单词' };
const expressions: Record<string, string> = {
  learn: 'learn → learned → learning · learn English（学英语）',
  study: 'study → studies → studied · study for a test（为考试学习）',
  review: 'review → reviewed · review the words（复习单词）',
  make: 'make → made → making · make a plan（制订计划）',
  take: 'take → took → taken · take notes（记笔记）',
  go: 'go → went → gone · go to school（去上学）',
  write: 'write → wrote → written · write a letter（写信）',
  read: 'read（现在式 /riːd/）→ read（过去式 /red/）· read aloud（朗读）',
  help: 'help → helped · help with homework（帮忙做作业）',
  work: 'work → worked · work together（一起合作）',
  play: 'play → played · play basketball（打篮球）',
  practice: 'practice → practiced · practice speaking（练习口语）',
  observe: 'observe → observed → observation · observe a change（观察变化）',
  compare: 'compare → compared → comparison · compare A with B（把 A 和 B 作比较）',
  evidence: 'evidence 是不可数名词 · a piece of evidence（一条证据）',
  predict: 'predict → predicted → prediction · make a prediction（作出预测）',
  conclude: 'conclude → conclusion · draw a conclusion（得出结论）',
  conclusion: 'conclude → conclusion · draw a conclusion（得出结论）',
};

const unconfirmedMessage = (stored: boolean) => '这组练习已有提交。' +
  (stored ? '本机答案仍保留。' : '答案还在当前页面。') + '请在先提交的窗口或设备查看结果。';

export function usePractice(onResult: (result: SessionResult, recap: PracticeRecap, alreadyCompleted?: boolean) => void) {
  const draft = ref<PracticeDraft | null>(null);
  // The paper stays intact when a parent changes the cap. Do not carry its
  // old credit estimate into a resumed lesson or write it back to the draft.
  const resumedCredit = ref<number|null|undefined>(undefined);
  const reviewNotice=computed(()=>{
    const state=draft.value;
    if(!state || state.assessmentDays || state.unitTest || state.waitingForSync)return '';
    if(resumedCredit.value===null)return '上次的答案已保留。可计入的复习题数以交卷时为准。';
    const total=state.words.filter(w=>w.queueKind==='review').length||state.words.length;
    const credit=resumedCredit.value ?? state.creditableReviews;
    if(credit==null || credit>=total)return '';
    if(credit===0)return '本组复习只作巩固，不增加积分或周报词次。';
    return '预计本组 '+credit+' 题计入复习，另 '+(total-credit)+' 题只作巩固，不增加积分或周报词次。';
  });
  const typed = ref('');
  const listeningFallback = ref(false);
  const audioNotice = ref('');
  const audioWaiting = ref('');
  const error = ref('');
  const loading = ref(true);
  const saving = ref(false);
  const saveFailed = ref(false);
  const storageFailed = ref(false);
  const progressChanged = ref(false);
  const elsewhere = ref(false);
  const newerOnDevice = ref(false);
  const syncNotice = ref('');
  let deferred: ReturnType<typeof setTimeout> | undefined;
  function clearDeferred() { clearTimeout(deferred); deferred = undefined; }
  // A WebView can signal "online" before the local Wi-Fi route is ready,
  // or omit the event after reopening from an offline cold start.
  let retry: ReturnType<typeof setTimeout> | undefined;
  let backoff = 1200;
  function stopRetry() {
    clearTimeout(retry);
    retry = undefined;
    backoff = 1200;
  }
  function retryPending() {
    const serial = sequence;
    const pending = readPractice(track,true);
    if (retry || !pending || pending.sessionId !== draft.value?.sessionId ||
        !hasPendingCheckpoint(pending) || !pageShown || storageFailed.value ||
        (typeof document !== 'undefined' && document.hidden)) return;
    retry = setTimeout(() => {
      retry = undefined;
      if (active && serial === sequence && practiceProfileIsCurrent(loadedProfile)) checkOnReturn();
    }, backoff);
    backoff = Math.min(backoff * 2, 30000);
  }
  function receiveSync(status: SyncStatus) {
    if (!active || !checkProfile() || checkSettled() || progressChanged.value) return;
    if (status === 'changed') {
      elsewhere.value = true;
      syncNotice.value = '';
      pauseForProgress();
      return;
    }
    if (status === 'offline' || status === 'local') {
      syncNotice.value = status === 'offline' ? '进度已留在本机。连上学习服务器后再同步。' : '进度已留在本机，暂时无法在别处续学。';
      if (status === 'offline') retryPending();
      else stopRetry();
    } else if (status === 'saved' || status === 'ready') {
      stopRetry();
      syncNotice.value = '已同步，可在其他设备继续';
    }
    checkProgress();
  }
  function flushDraft() {
    clearDeferred();
    const state = draft.value;
    if (!state || !familyDeviceSession(loadedProfile.session.token) || storageFailed.value || saving.value ||
        state.waitingForSync || progressChanged.value || !active || !checkProfile()) return;
    const serial = sequence;
    void syncDraft(loadedProfile,track,state.sessionId).then(status => {
      if (serial === sequence && !saving.value && !deferred) receiveSync(status);
    });
  }
  async function reload() {
    if (elsewhere.value && draft.value) {
      if (saving.value || !checkProfile()) return;
      const state = draft.value;
      saving.value = true;
      const status = await latestPractice(loadedProfile,state.sessionId,savedVersion);
      saving.value = false;
      if (!active || !checkProfile() || checkSettled()) return;
      if (status === 'local' || status === 'offline' || status === 'skipped') {
        syncNotice.value = status === 'local' ? '本机空间不足，答案仍保留，请腾出空间再试。' : '还没连上学习服务器，原进度仍保留，请联网再试。';
        return;
      }
    }
    return load(originalRequest, lesson);
  }
  let savedVersion = '';
  let active = true;
  let sequence = 0;
  let audioAttempt = 0;
  let audioWait: ReturnType<typeof setTimeout> | undefined;
  function clearAudioWait() {
    clearTimeout(audioWait);
    audioWait = undefined;
    audioWaiting.value = '';
  }
  let stopPreparing: (() => void) | undefined;
  const voiceStatus = ref<VoiceStatus>();
  const voiceLabel = computed(() => draft.value?.waitingForSync ? '' :
    voicePackLabel(voiceStatus.value, !!audioNotice.value && !audioWaiting.value));
  const voiceRetry = computed(() => canRetryVoicePack(voiceStatus.value));
  function prepareAudio(manual = false) {
    const group = draft.value;
    if (progressChanged.value || !group || group.unitTest || group.assessmentDays || group.waitingForSync || group.syncedResult || !checkProfile()) return;
    stopPreparing?.();
    const run = sequence;
    stopPreparing = prepareWordAudio(group.words, status => {
      if (active && sequence === run && !paused.value && draft.value === group && practiceProfileIsCurrent(loadedProfile)) {
        voiceStatus.value = status;
      }
    }, manual);
  }
  function reconnect() {
    flushDraft();
    checkOnReturn();
    resumePending();
    if (voiceStatus.value && !['ready','loading','limited','full'].includes(voiceStatus.value.state)) prepareAudio();
  }
  let cancelPlayback: (() => void) | undefined;
  let resolvedSession = '';
  let lesson: CourseId | undefined;
  let loadedProfile = capturePracticeProfile();
  const paused = ref(false);
  const canResume = ref(false);
  const assessment = computed(() => draft.value?.unitTest || (draft.value?.assessmentDays ?? (request.focus === 'recall' ? 7 : request.focus === 'recall30' ? 30 : undefined)));
  let track = '';
  let request: PracticeRequest = { mode: 'normal' };
  let originalRequest = request;
  const title = ref('单词练习');
  const progress = computed(() => practiceProgress(draft.value));
  const currentStep = computed(() => draft.value?.steps[draft.value.cursor]);
  const word = computed(() => currentStep.value && draft.value?.words[currentStep.value.word]);
  const exercise = computed<PracticeExercise>(() => {
    const kind = currentStep.value?.exercise ?? word.value?.exercise ?? 'read';
    return listeningFallback.value && kind === 'listen' ? 'read' : kind;
  });
  const isTiles = computed(() => exercise.value === 'tiles');
  const audioSpelling = computed(() => isTiles.value || exercise.value === 'dictation');
  const canPreview = computed(() => !!word.value?.spelling && !draft.value?.picked && !assessment.value && !audioSpelling.value);
  const preview = computed(() => canPreview.value && !!draft.value?.previewOpen);
  const revealed = computed(() => !assessment.value && (preview.value || !!draft.value?.picked));
  const hearing = computed(() => !preview.value && (audioSpelling.value || exercise.value === 'listen') && !listeningFallback.value);
  const canRestoreListening = computed(() => listeningFallback.value && !preview.value &&
    !assessment.value && !draft.value?.picked && !!word.value);
  const soundCue = computed(() => {
    const item = word.value;
    return hearing.value && audioSpelling.value && !assessment.value && !revealed.value &&
      draft.value?.audioStarted && item ? dictationCue(item) : '';
  });
  const typedExercise = computed(() => exercise.value === 'write' || exercise.value === 'context' || audioSpelling.value);
  // Optional self-evaluation only. This state lives on the current card
  // and never requests a microphone or influences a submitted answer.
  const speaking = ref(0);
  const speakingLabel = computed(() => ['跟读练一练', '遮住原句', '对照原句', '再跟读一次'][speaking.value]);
  const completedContext = computed(() => {
    const item = word.value;
    if (assessment.value || !draft.value?.picked || exercise.value !== 'context' || !item?.contextPrompt) return '';
    const source=item.example;
    const parts=item.contextPrompt.split('_____');
    if(source && parts.length===2 && source.startsWith(parts[0]) && source.endsWith(parts[1]) &&
       source.slice(parts[0].length,source.length-parts[1].length).toLowerCase()===item.spelling.toLowerCase())return source;
    const sentence = item.contextPrompt.replace(/_____/g, () => item.contextAnswer || item.spelling);
    return sentence.charAt(0).toUpperCase() + sentence.slice(1);
  });
  function speakAlong() {
    if (!word.value?.example || !draft.value?.picked || assessment.value || saving.value ||
      paused.value || progressChanged.value || !checkProfile()) return;
    if (!speaking.value || speaking.value === 3) {
      speaking.value = 1;
      if (word.value.exampleAudioUrl) replayExample();
    } else {
      resetPracticeAudio();
      speaking.value++;
    }
  }
  function stopSpeaking() {
    speaking.value = 0;
    resetPracticeAudio();
  }
  const singleSlot = computed(() => exercise.value === 'context' && !!word.value?.contextAnswer);
  const phrase = computed(() => !assessment.value && !singleSlot.value && !!word.value?.spelling.includes(' '));
  const hasGap = computed(() => phrase.value && !revealed.value && !isTiles.value && typedExercise.value &&
    /…/.test(word.value?.spelling || ''));
  const inputCue = computed(() => !listeningReady.value ? '先点「听发音」'
    : assessment.value ? '输入英文单词或短语'
    : singleSlot.value ? '只写空缺的一个词' : hasGap.value ? '只写固定的英文部分' : phrase.value ? '输入英文短语，词间留空格' : '输入英文单词');
  const prompt = computed(() => preview.value ? '读一读，再合上卡片试试' : assessment.value ? '看中文，独立写出英文'
    : audioSpelling.value && listeningFallback.value ? (isTiles.value ? '看中文，按顺序点字母' : '看中文，写出英文')
    : exercise.value === 'listen' && showPictures.value ? '听发音，选图或词义' : captions[exercise.value]);
  const expected = computed(() => exercise.value==='context' && word.value ? contextTarget(word.value) : typedExercise.value || exercise.value === 'spell' ? word.value?.spelling : word.value?.meaning);
  const tiles = computed(() => isTiles.value && word.value && draft.value
    ? letterBank(word.value.spelling, draft.value.sessionId + ':' + draft.value.cursor, typed.value, draft.value.tileIds) : []);
  const tileAnswer = computed(() => formatTileAnswer(word.value?.spelling ?? '', typed.value));
  function addLetter(id: number) {
    const tile = tiles.value[id];
    const state = draft.value;
    if (!state || !tile || tile.used || !listeningReady.value || !checkProfile() || state.picked) return;
    if (!Array.isArray(state.tileIds) || state.tileIds.length !== typed.value.length) {
      state.tileIds = Array(typed.value.length).fill(-1);
    }
    state.tileIds.push(id);
    typed.value += tile.letter;
    persist();
  }
  function removeLetter(all = false) {
    const state = draft.value;
    if (!state || !isTiles.value || !checkProfile() || state.picked) return;
    typed.value = all ? '' : [...typed.value].slice(0, -1).join('');
    if (state.tileIds) state.tileIds = state.tileIds.slice(0, typed.value.length);
    persist();
  }
  const options = computed(() => {
    const state = draft.value, step = currentStep.value;
    if (!state || !step || typedExercise.value || preview.value) return [];
    return practiceChoices(state.sessionId, state.words, step.word,
      exercise.value === 'spell' ? 'spelling' : 'meaning', step.retry, state.picked, state.choicePool, state.grade,step.round);
  });
  const usageCue = computed(() => {
    const cue = word.value?.usageCue;
    if (!cue || (!revealed.value && (exercise.value === 'read' || hearing.value))) return '';
    return cue;
  });
  const cloze = computed(() => {
    if (assessment.value || revealed.value || exercise.value !== 'context') return '';
    return word.value?.contextPrompt ? word.value.contextPrompt+(word.value.contextAnswer?'（仅填空缺的一个词）':'') : '';
  });
  const wordLengths = computed(() => {
    if (!cloze.value) return '';
    const parts = (word.value?.contextAnswer||word.value?.spelling)?.split('/')[0].trim().split(/\s+/) ?? [];
    const counts = parts.map(part => part.normalize('NFKD').replace(/[^a-z0-9]/gi, '').length);
    if (!counts.length || counts.includes(0)) return '';
    const phrase = counts.length > 1 ? counts.length + ' 个词 · ' : '';
    return phrase + counts.join(' + ') + (parts.some(part => /[0-9]/.test(part)) ? ' 个字母或数字' : ' 个字母');
  });
  const exampleParts = computed(() => {
    const item = word.value;
    if (!revealed.value || !item?.example) return [];
    return exampleSegments(item.example, item.spelling, item.exampleForm?.phrase);
  });
  const expression = computed(() => (draft.value?.grade ?? 0) >= 5 && revealed.value ? expressions[word.value?.spelling.toLowerCase() || ''] : undefined);
  const canShowHint = computed(() => !!draft.value && !assessment.value && !draft.value.picked &&
    !draft.value.assisted && (word.value?.spelling.length ?? 0) > 1 &&
    (exercise.value === 'write' || exercise.value === 'context' ||
      (exercise.value === 'spell' && (word.value?.showSpellingHint || draft.value.grade <= 2))));
  const spellingHint = computed(() => !revealed.value && !assessment.value && draft.value?.initialHint ? (exercise.value==='context' && word.value?.contextAnswer || word.value?.spelling)?.slice(0, 1) : '');
  const listeningReady = computed(() => !hearing.value || !!draft.value?.audioStarted || !!draft.value?.picked);
  const courseImage = (choice: string) => (draft.value?.grade ?? 9) <= 2 && ['read', 'listen'].includes(exercise.value)
    ? draft.value?.words.find(item => item.meaning === choice)?.courseImage : undefined;
  const showPictures = computed(() => (draft.value?.grade ?? 9) <= 2 &&
    (exercise.value === 'read' || exercise.value === 'listen') &&
    ((options.value.length>1 && options.value.every(courseImage)) || (!options.value.some(courseImage) && completePictures(options.value))));
  const memoryPicture = computed(() => revealed.value && word.value && (draft.value?.grade ?? 9) <= 3
    ? pictureFor(word.value.meaning) : undefined);
  function pictureStyle(choice: string) {
    const image = courseImage(choice);
    if (!image) return undefined;
    const offset = (index: number, count: number) => count > 1 ? index * 100 / (count - 1) : 0;
    return { backgroundImage: 'url("' + image.src + '")', backgroundSize: (image.columns * 100) + '% ' + (image.rows * 100) + '%', backgroundPosition: offset(image.column, image.columns) + '% ' + offset(image.row, image.rows) + '%' };
  }
  const wrongHint = computed(() => {
    if (!draft.value?.picked || draft.value.correct || !expected.value) return '';
    if (draft.value.picked === '—') return '可以先看正确答案，再继续下一题。';
    const picked = draft.value.picked;
    const item = word.value;
    const alternative = item && typedExercise.value && !singleSlot.value
      ? alternateFormHint(item,picked) : '';
    if (alternative) return alternative;
    if (typedExercise.value && !singleSlot.value && item?.usageContrasts?.length) {
      const other = item.usageContrasts.find(row => matchesPracticeSpelling(picked, row.spelling, item.meaning));
      if (other) return '你写的「' + other.spelling + '」对应「' + other.cue + '」。本题练的是「' + item.spelling + '」。';
    }
    if (!typedExercise.value && item) {
      const spelling = exercise.value === 'spell';
      const other = choiceContrast(picked, spelling ? 'spelling' : 'meaning', draft.value.words, draft.value.choicePool);
      if (other) return (spelling ? picked + ' 是「' + other + '」' : other + ' 是「' + picked + '」') +
        '。' + item.spelling + ' 才是「' + item.meaning + '」。';
    }
    if (exercise.value === 'context') return spellingFeedback(picked, expected.value, true, true) ||
      '读完整句话，看看这里应用「' + expected.value + '」。';
    if (!typedExercise.value && exercise.value !== 'spell') return '你选了「' + draft.value.picked + '」，这个词的意思是「' + expected.value + '」。';
    return listeningDifference(picked, expected.value) || soundContrast(picked, expected.value) || spellingFeedback(picked, expected.value, false, true);
  });
  function support(state: PracticeDraft): CorrectionSupport {
    const item = word.value;
    return item ? practiceEvidence({ exercise: exercise.value },{readingFallback:state.readingFallbackNow,assisted:state.assisted}) : 'independent';
  }
  const answerFeedback = computed(() => {
    const state = draft.value;
    if (assessment.value) return draft.value?.unitTest ? '答案已记录，交卷后看结果' : '答案已记录';
    if (!state?.correct) return wrongHint.value;
    const kind = support(state);
    if (kind === 'reading') return audioSpelling.value ? '看中文答对了' : '看词答对了';
    if (isTiles.value) return '拼对了！';
    if(typedExercise.value && word.value?.spelling && /[\u0300-\u036f]/.test(state.picked.normalize('NFD')) &&
      !/[\u0300-\u036f]/.test(word.value.spelling.normalize('NFD')))return '意思对了，教材拼写不加重音符号，写作 '+word.value.spelling+'。';
    if (kind === 'hint') return '借助提示答对了';
    if (kind === 'choice' && currentStep.value?.retry) return '这次从选项里认对了';
    return currentStep.value?.retry ? '这次自己答对了' : '答对了';
  });

  const timer = createPracticeTimer();
  let pageShown = true;
  function markPractice() {
    const shown = pageShown && (typeof document === 'undefined' || !document.hidden);
    timer.mark(draft.value, active && shown && !paused.value && !progressChanged.value && !resolvedSession);
  }
  function showPractice(shown: boolean) {
    pageShown = shown;
    markPractice();
    if (!shown) stopRetry();
    if (!shown && deferred) flushDraft();
  }

  function pauseForProgress() {
    stopRetry();
    progressChanged.value = true;
    timer.mark(null);
    stopPreparing?.();
    resetPracticeAudio();
  }

  // Do not swap in a different question under the child's finger. A receipt
  // always wins, even if this page previously paused for an unfinished draft.
  function checkProgress() {
    if (!checkProfile() || !draft.value || checkSettled() || progressChanged.value || saving.value) return;
    const latest = readPractice(track, true);
    if (latest && practiceVersion(latest) !== savedVersion) pauseForProgress();
  }

  let checking = 0;
  // A return from another app or tab can find a newer answer (or receipt)
  // even if localStorage never changed on this device. Never replace the
  // live question while the child is typing or the answer is being saved.
  function checkOnReturn() {
    checkProgress();
    const state = draft.value;
    if (!pageShown || (typeof document !== 'undefined' && document.hidden) ||
        !state || !active || loading.value || paused.value || progressChanged.value ||
        storageFailed.value || saving.value || deferred || state.waitingForSync ||
        !familyDeviceSession(loadedProfile.session.token) || checking === sequence ||
        resolvedSession === state.sessionId || !checkProfile()) return;
    const serial = sequence;
    checking = serial;
    void refreshContinuity(loadedProfile,track).then(outcome => {
      if (!active || sequence !== serial || !checkProfile() || checkSettled() ||
          progressChanged.value || saving.value || storageFailed.value || !draft.value) return;
      if (outcome.status === 'changed') return receiveSync('changed');
      const current = readPractice(track,true);
      if (current && current.sync && practiceVersion(current) !== savedVersion) {
        newerOnDevice.value = true;
        syncNotice.value = '';
        pauseForProgress();
      } else if (current?.sessionId === draft.value.sessionId && !deferred) {
        if (hasPendingCheckpoint(current)) {
          if (outcome.status === 'offline' || outcome.status === 'local') receiveSync(outcome.status);
        } else if (current.sync?.editId && current.sync.editId === current.writeId && outcome.status !== 'offline') {
          receiveSync('ready');
        }
      }
    }).finally(() => { if (checking === serial) checking = 0; });
  }

  function persist() {
    if (!draft.value || !checkProfile() || checkSettled() || progressChanged.value) return;
    markPractice();
    draft.value.typed = typed.value;
    const outcome = writePractice(track, draft.value, savedVersion);
    if (outcome === 'changed') { pauseForProgress(); return; }
    stopRetry();
    storageFailed.value = outcome === 'failed';
    if (outcome === 'saved') {
      savedVersion = practiceVersion(draft.value);
      if (familyDeviceSession(loadedProfile.session.token)) {
        clearDeferred();
        if (!hasPendingCheckpoint(draft.value)) {
          syncNotice.value = '';
          return;
        }
        syncNotice.value = '正在同步进度…';
        if (draft.value.typed && !draft.value.picked) deferred = setTimeout(flushDraft,350);
        else flushDraft();
      }
    }
    checkSettled();
  }

  function checkSettled() {
    const state = draft.value;
    if (!active || paused.value || !state || loadedProfile.childId !== state.childId || !practiceProfileIsCurrent(loadedProfile)) return false;
    if (resolvedSession === state.sessionId) return true;
    const recap = readPracticeRecap(state.sessionId);
    if (!recap || recap.result.total !== state.words.length || resultOnlyOnPage(recap)) return false;
    stopRetry();
    resolvedSession = state.sessionId;
    forgetPractice(track, state.childId, state.sessionId);
    forgetPreparedLesson(state.preparedLesson || state.courseId, state);
    storageFailed.value = false;
    resetPracticeAudio();
    onResult(recap.result, recap, true);
    return true;
  }

  async function load(next: PracticeRequest & { sourceReceipt?: string }, prepareId?: CourseId) {
    if (paused.value || !active || !checkProfile() || checkSettled()) return;
    speaking.value = 0;
    const serial = ++sequence;
    resumedCredit.value=undefined;
    stopPreparing?.();
    voiceStatus.value = undefined;
    resetPracticeAudio();
    listeningFallback.value = false;
    lesson = prepareId;
    const profile = capturePracticeProfile();
    loadedProfile = profile;
    originalRequest = next;
    const { sourceReceipt,alternate,...parameters } = next;
    request = coursePracticeRequest(parameters, prepareId);
    track = [next.mode, next.unitId || '', next.focus || '', next.wordIds?.join(',') || ''].join('|') + (next.group ? ':group:' + next.group : '') + courseTrackSuffix(prepareId) + (alternate && /^[a-f0-9-]{36}$/i.test(alternate)?':session:'+alternate:'');
    resolvedSession = '';
    loading.value = true; error.value = ''; draft.value = null;
    clearDeferred();
    stopRetry();
    syncNotice.value = '';
    let continuityStatus: SyncStatus = 'skipped';
    newerOnDevice.value = elsewhere.value = progressChanged.value = storageFailed.value = saveFailed.value = false;
    typed.value = '';
    try {
      if (familyDeviceSession(profile.session.token) && profile.childId) {
        const previous = readPractice(track,true);
        const synced = await refreshContinuity(profile,track);
        if (!active || serial !== sequence) return;
        requirePracticeProfile(profile);
        const receipt = previous && readPracticeRecap(previous.sessionId);
        if (receipt) {
          resolvedSession = receipt.sessionId;
          onResult(receipt.result,receipt,true);
          return;
        }
        const current = readPractice(track,true);
        if (current && synced.status === 'changed') {
          draft.value = current;
          savedVersion = practiceVersion(current);
          elsewhere.value = true;
          pauseForProgress();
          return;
        }
        continuityStatus = synced.status;
      }
      const saved = readPractice(track, true);
      savedVersion = practiceVersion(saved);
      if (saved && (!saved.unitTest || saved.waitingForSync)) {
        if (prepareId && !saved.courseId) saved.courseId = prepareId;
        draft.value = saved;
        markPractice();
        typed.value = saved.typed || '';
        title.value = saved.title;
        if(next.mode==='review' && !saved.unitTest && !saved.assessmentDays && !saved.waitingForSync) {
          resumedCredit.value=null;
          void fetchToday().then(today=>{
            if(!active || serial!==sequence || !practiceProfileIsCurrent(profile) ||
                today.child?.id!==saved.childId || draft.value?.sessionId!==saved.sessionId ||
                !Number.isSafeInteger(today.reviewRemaining) || today.reviewRemaining!<0) return;
            resumedCredit.value=today.reviewRemaining!;
          }).catch(()=>{ /* Preserve the lesson and avoid promising a stale credit. */ });
        }
        listeningFallback.value = !!saved.readingFallbackNow && !saved.listeningRestored;
        if (checkSettled()) return;
        if (hasPendingCheckpoint(saved) && (continuityStatus === 'offline' || continuityStatus === 'local')) {
          receiveSync(continuityStatus);
        } else if (saved.sync && saved.sync.editId === saved.writeId && continuityStatus !== 'skipped') {
          syncNotice.value = continuityStatus === 'offline' ? '已打开本机进度，联网后会核对最新进度。' : '已接上学习进度';
        }
        if (saved.settlementUnconfirmed && !saved.syncedResult) {
          saveFailed.value = true;
          error.value = unconfirmedMessage(true);
        } else if (saved.waitingForSync) void finish();
        else prepareAudio();
        return;
      }
      if(alternate&&!saved)throw new Error('这份进度已变化，请回首页重新选择。');
    const prepared = lesson && readPreparedLesson(lesson);
      const themed=next.unitId?.startsWith('original-') || next.wordIds?.some(id=>id.startsWith('original-'));
      const catalog = prepared || (!lesson && !themed) ? [] : await loadCourseCatalog().catch(() => []);
      if (!active || serial !== sequence) return;
      requirePracticeProfile(profile);
      // A test can be completed on another device. Check the server before
      // resuming, but keep a local unfinished paper usable on a network failure.
      const raw = prepared || await startPractice(request).catch(error => {
        const status = (error as { status?: number })?.status;
        if (saved?.unitTest && request.focus === 'unitTest' &&
            (status == null || status === 408 || (status >= 500 && status <= 599))) return saved;
        throw error;
      });
      if (!active || serial !== sequence) return;
      requirePracticeProfile(profile);
      if (profile.childId && raw.childId !== profile.childId) throw new Error('题组与当前孩子不一致，请重新进入。');
      if (raw.completedTest?.unitTest && raw.unitTest) {
        const recap = testReceipt(raw.sessionId, raw.childId, raw.completedTest);
        if (rememberPracticeRecap(recap)) forgetPractice(track, raw.childId, raw.sessionId);
        else holdResultForPage(recap);
        resolvedSession = raw.sessionId;
        onResult(recap.result, recap, true);
        return;
      }
      if (raw.unitTest && saved?.unitTest && saved.sessionId === raw.sessionId) {
        draft.value = saved;
        markPractice();
        title.value = saved.title;
        typed.value = saved.typed || '';
        if (raw === saved) {
          syncNotice.value = '正在使用本机保存的单元测试，连接恢复后可以交卷。';
          if (familyDeviceSession(profile.session.token) && hasPendingCheckpoint(saved)) retryPending();
        } else if (saved.sync && saved.sync.editId === saved.writeId && continuityStatus !== 'offline') {
          syncNotice.value = '已接上学习进度';
        }
        checkProgress();
        return;
      }
      const pack = catalog.find(item => item.id === lesson) ||
        catalog.find(item => item.words.some(entry => raw.words.some(word => word.id === entry.id)));
      const packet = pack && !raw.unitTest && !raw.assessmentDays ? decorateCoursePacket(raw, pack) : raw;
      if (!selectedPracticeChild()) {
        rememberPracticeChild(packet.childId);
        loadedProfile = capturePracticeProfile();
      }
      title.value = packet.title;
      if (!packet.words.length) return;
      draft.value = { ...packet, sourceReceipt, courseId: prepareId, dailyPractice: next.focus === 'today', cursor: 0, steps: packet.words.map((_, word) => ({ word, retry: false })), answers: [], picked: '', correct: false, typed: '', writtenAt: Date.now() };
      persist();
      prepareAudio();
    } catch (e) { if (active && serial === sequence) error.value = errorMessage(e); }
    finally { if (serial === sequence) loading.value = false; }
  }

  function choose(value: string) {
    if (!checkProfile()) return;
    const state = draft.value, step = currentStep.value, item = word.value;
    const answer = isTiles.value && value !== '—' ? tileAnswer.value : value.trim();
    if (progressChanged.value || !state || !step || !item || state.picked || preview.value || !answer || (!expected.value && !assessment.value) || !listeningReady.value) return;
    const correct = assessment.value ? false : exercise.value === 'spell' || typedExercise.value
      ? matchesPracticeSpelling(answer, expected.value!, word.value?.meaning, exercise.value === 'write', !isTiles.value,
        exercise.value === 'context' ? item.contextPrompt : undefined)
      : answer === expected.value!.trim();
    state.picked = answer;
    state.correct = correct;
    if (!step.retry) {
      state.answers[step.word] = { wordId: item.id, answer, ...(state.readingFallbackNow ? { readingFallback: true } : {}), ...(state.assisted ? { assisted: true } : {}) };
    } else if (correct && !assessment.value) {
      (state.corrections ??= []).push({wordId:item.id,support:support(state),exercise:exercise.value});
    }
    scheduleRecheck(state, correct, !!state.assisted || !!state.readingFallbackNow);
    persist();
  }

  async function finish() {
    const state = draft.value;
    if (progressChanged.value || !state || saving.value || state.answers.length !== state.words.length) return;
    const started = loadedProfile;
    const serial = sequence;
    if (!checkProfile()) return;
    if (checkSettled()) return;
    if (state.settlementUnconfirmed && !state.syncedResult) { error.value = unconfirmedMessage(!storageFailed.value); return; }
    const savedTrack = track;
    timer.mark(state, false);
    saving.value = true; error.value = ''; saveFailed.value = false;
    clearDeferred();
    stopRetry();
    state.waitingForSync = true;
    state.finishedAt ??= Date.now();
    persist();
    const submittedVersion = savedVersion;
    try {
      if (progressChanged.value || resolvedSession === state.sessionId) return;
      const version = !state.syncedResult && familyDeviceSession(started.session.token)
        ? await beforeSubmit(started, savedTrack, state) : undefined;
      if (!practiceProfileIsCurrent(started) || checkSettled()) return;
      const result = state.syncedResult ?? await submitPracticeOnce(state.sessionId, state.answers, practiceSeconds(state), version, state.finishedAt);
      if (!learningSessionIsCurrent(started.session)) return;
      if (serial === sequence && checkSettled()) return;
      const recap = practiceRecap(state, result);
      const stored = rememberPracticeRecap(recap);
      if (stored) {
        forgetPractice(savedTrack, state.childId, state.sessionId);
        forgetPreparedLesson(state.preparedLesson || state.courseId, state);
      } else {
        state.syncedResult = result;
        writePractice(savedTrack, state, submittedVersion);
      }
      if (active && serial === sequence && practiceProfileIsCurrent(started)) {
        resolvedSession = state.sessionId;
        if (!stored) holdResultForPage(recap);
        onResult(result, readPracticeRecap(state.sessionId) ?? recap);
      }
    } catch (e) {
      if (!active || serial !== sequence || !practiceProfileIsCurrent(started) || checkSettled()) return;
      if ((isSettlementConflict(e) || syncConflict(e)) && familyDeviceSession(started.session.token)) {
        const status = await latestPractice(started,state.sessionId);
        if (!active || serial !== sequence || !practiceProfileIsCurrent(started) || checkSettled()) return;
        if (status === 'changed' || status === 'saved') {
          elsewhere.value = true;
          syncNotice.value = '';
          pauseForProgress();
          return;
        }
      }
      saveFailed.value = true;
      if (isSettlementConflict(e)) {
        state.settlementUnconfirmed = true;
        persist();
        error.value = unconfirmedMessage(!storageFailed.value);
      } else {
        const reason = errorMessage(e);
        const saved = !storageFailed.value && readPractice(savedTrack, true);
        error.value = /^网络(连接失败|响应较慢)/.test(reason) && saved && saved.sessionId === state.sessionId && saved.waitingForSync
          ? '答案已保存在这台设备上。联网后会自动重试，也可以点「重试保存」。'
          : reason;
      }
    } finally { saving.value = false; }
  }

  function next() {
    const state = draft.value;
    if (progressChanged.value || !state?.picked || saving.value || !checkProfile()) return;
    if (checkSettled()) return;
    resetPracticeAudio();
    if (state.cursor + 1 === state.steps.length) { void finish(); return; }
    speaking.value = 0;
    state.cursor++;
    state.picked = ''; state.correct = false;
    state.assisted = false; state.previewOpen = false; state.initialHint = false;
    state.audioStarted = false; state.readingFallbackNow = false; state.listeningRestored = false;
    typed.value = ''; state.tileIds = undefined; listeningFallback.value = false;
    persist();
  }

  function resetPracticeAudio() {
    ++audioAttempt;
    clearAudioWait();
    audioNotice.value = '';
    const cancel = cancelPlayback;
    cancelPlayback = undefined;
    cancel?.();
  }

  function silencePractice() {
    if (cancelPlayback || audioWait !== undefined) resetPracticeAudio();
  }

  function visibilityChanged() {
    markPractice();
    if (typeof document !== 'undefined' && document.hidden) {
      stopRetry();
      if (deferred) flushDraft();
      silencePractice();
      checkProgress();
    } else checkOnReturn();
  }

  // Keep unsaved answers in this page only. Switching back does not silently
  // resume a task or allow a stale request to navigate to a different child.
  function checkProfile() {
    if (!active) return false;
    if (!paused.value && practiceProfileIsCurrent(loadedProfile)) return true;
    if (!paused.value) {
      timer.mark(null);
      paused.value = true;
      stopRetry();
      stopPreparing?.();
      ++sequence;
      resetPracticeAudio();
    }
    const current = capturePracticeProfile();
    canResume.value = !!loadedProfile.childId && current.childId === loadedProfile.childId &&
      current.account === loadedProfile.account && learningSessionIsCurrent(loadedProfile.session);
    return false;
  }

  function resumeProfile() {
    checkProfile();
    if (!active || !paused.value || !canResume.value || saving.value) return;
    loadedProfile = capturePracticeProfile();
    paused.value = canResume.value = false;
    if (checkSettled()) return;
    // Prefer the latest persisted cursor if another tab has continued this draft.
    if (!progressChanged.value && draft.value && (storageFailed.value || draft.value.syncedResult)) {
      loading.value = false;
      persist();
      resumePending();
    } else {
      void load(originalRequest, lesson);
    }
  }

  function playPracticeAudio(item: PracticeDraft['words'][number], example = false, speed: 1 | 0.8 = 1) {
    const state = draft.value;
    if (!state || !active || !checkProfile()) return;
    resetPracticeAudio();
    const profile = loadedProfile;
    markPractice();
    const cursor = state.cursor, attempt = audioAttempt;
    const current = () => active && attempt === audioAttempt && draft.value === state &&
      state.cursor === cursor && practiceProfileIsCurrent(profile);
    audioWait = setTimeout(() => {
      if (!current()) return;
      audioWaiting.value = example ? 'example' : speed < 1 ? 'slow' : 'word';
      audioNotice.value = example ? '正在准备例句发音…' : speed < 1 ? '正在准备慢速发音…' : '正在准备发音…';
    }, 450);
    let normalSpeed=false;
    const cancel = playWordAudio(example ? { ...item, spelling: item.example, audioUrl: item.exampleAudioUrl } : item, () => {
      if (!current()) return;
      clearAudioWait();
      if (!example && hearing.value && state.audioStarted && !state.picked) {
        // A replay failure must not reveal the answer or turn a first
        // successful listen into an assisted attempt.
        audioNotice.value = '这次没能重播，可以再听一次，或按刚才听到的作答。';
      } else if (!example && hearing.value && !state.picked) {
        useReading();
        audioNotice.value = audioSpelling.value ? '声音暂时播不了，可以再点「听发音」，也可以看中文继续。' : '暂时播不了，这题改成看词作答。';
      }
      else audioNotice.value = example
        ? '例句暂时播不了，可以先读句子，稍后再听。'
        : '暂时播不了，可以看词继续，稍后再听。';
    }, () => {
      if (!current()) return;
      clearAudioWait();
      audioNotice.value = normalSpeed?'设备不支持变速，已用原速播放。':'';
      if (!example && hearing.value) {
        state.audioStarted = true;
        persist();
      }
    }, speed,()=>{
      if(!current())return;
      normalSpeed=true;
      audioNotice.value='设备不支持变速，已用原速播放。';
    },()=>{
      if(!current())return;
      clearAudioWait();
      audioNotice.value='播放被打断，请点发音按钮再听一次。';
    });
    if (attempt === audioAttempt) cancelPlayback = cancel;
    else cancel();
  }

  function replay() {
    if (word.value) playPracticeAudio(word.value);
  }

  function replaySlow() {
    if (word.value) playPracticeAudio(word.value, false, 0.8);
  }

  function replayExample() {
    const item = word.value;
    if (item?.exampleAudioUrl) playPracticeAudio(item, true);
  }

  function useReading() {
    if (checkProfile() && hearing.value && draft.value && !draft.value.picked) {
      resetPracticeAudio();
      listeningFallback.value = true;
      draft.value.readingFallbackNow = true;
      draft.value.listeningRestored = false;
      persist();
    }
  }

  function restoreListening() {
    const state = draft.value;
    if (!state || !canRestoreListening.value || !checkProfile() || saving.value) return;
    listeningFallback.value = false;
    state.listeningRestored = true;
    // Re-enter the same question, preserving the letters, evidence and cursor.
    state.audioStarted = false;
    persist();
    replay();
  }

  function showHint() {
    if (!checkProfile() || !canShowHint.value || !draft.value) return;
    draft.value.assisted = true;
    draft.value.initialHint = true;
    persist();
  }

  function togglePreview() {
    if (!checkProfile() || !draft.value || !canPreview.value) return;
    resetPracticeAudio();
    // Revealing the full form always counts as help, including across a
    // refresh. It never submits an answer, changes the first score or costs points.
    draft.value.assisted = true;
    draft.value.previewOpen = !draft.value.previewOpen;
    persist();
  }

  function resumePending() {
    if (checkProfile() && !checkSettled() && !progressChanged.value && draft.value?.waitingForSync && (!draft.value.settlementUnconfirmed || draft.value.syncedResult)) void finish();
  }

  function picture(choice: string) {
    return showPictures.value ? pictureFor(choice) : undefined;
  }

  function dispose() { stopRetry(); if (deferred) flushDraft(); timer.mark(null); active = false; stopPreparing?.(); resetPracticeAudio(); }

  return { reviewNotice, speaking, speakingLabel, speakAlong, stopSpeaking, completedContext, progressChanged, elsewhere, newerOnDevice, syncNotice, checkProgress, checkOnReturn, showPractice, voiceStatus, voiceLabel, voiceRetry, prepareAudio, reconnect, silencePractice, visibilityChanged, preview, canPreview, revealed, togglePreview, isTiles, tileAnswer, hearing, audioSpelling, tiles, addLetter, removeLetter, draft, typed, error, audioNotice, audioWaiting, loading, saving, saveFailed, storageFailed, word, progress, currentStep, exercise, prompt, expected, options, cloze, usageCue, soundCue, inputCue, hasGap, wordLengths, exampleParts, spellingHint, expression, answerFeedback, title, typedExercise, listeningReady, assessment, canShowHint, memoryPicture, pictureStyle, load, reload, choose, next, replay, replaySlow, replayExample, useReading, restoreListening, canRestoreListening, showHint, checkSettled, checkProfile, paused, canResume, resumeProfile, resumePending, picture, persist, dispose };
}
