import {roomWordFocus} from './room-word-focus.mjs';
import { createRequestId } from './request-id.mjs';
import {
  ROOM_LESSONS, ROOM_LESSON_STEPS, ROOM_READ_ALONGS, advanceRoomLesson, answerRoomLesson, createRoomLessonState, currentRoomLessonStep,
  roomLessonExpired, isRoomLesson, markRoomLessonHint, parseRoomLessonState, roomLessonEvidence, roomLessonKey,
} from './room-language-lesson.mjs';

const AREAS = { garden: '示范花园', kitchen: '小屋厨房', lab: '科学观察台', balcony: '新场景 · 小阳台' };

export function createRoomLanguageView({
  container, activity, accountKey, childId, onEvidence, onClose, household, onPostcard,
  lightOnly = false, closeLabel = '回到小屋', onProgress, onSaveState,
}) {
  if (!isRoomLesson(activity)) throw new TypeError('Unknown room language task');
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  const storageKey = roomLessonKey(accountKey, activity);
  const modeKey = 'word-quest-room-lesson-view:'+encodeURIComponent(JSON.stringify([accountKey,childId]));
  const abort = new win.AbortController();
  const listen = { signal: abort.signal };
  const lesson = ROOM_LESSONS[activity];
  const activityTitle = lesson.title;
  const node = (tag, text, parent, cls) => {
    const element = doc.createElement(tag);
    if (cls) element.className = cls;
    if (text != null) element.textContent = text;
    parent?.append(element);
    return element;
  };
  const button = (text, run, parent, cls) => {
    const control = node('button', text, parent, cls);
    control.type = 'button';
    control.addEventListener('click', run, listen);
    return control;
  };

  function loadState() {
    if (!storageKey) return null;
    try { return parseRoomLessonState(win.localStorage.getItem(storageKey), activity); }
    catch { return null; }
  }
  function newState() {
    return createRoomLessonState(activity, createRequestId(win.crypto), Date.now());
  }
  let lastSaved=null,divergent=false;
  try{if(storageKey)lastSaved=win.localStorage.getItem(storageKey);}catch{}
  let state=parseRoomLessonState(lastSaved,activity)||newState();
  let old = roomLessonExpired(state),storyControl=null;
  let audio = null, utterance = null, audioTimer = 0, audioSerial = 0, playingReview = null;
  let ready = false, disposed = false, showTranscript = false, showCue = false, flash = null;
  let view = lightOnly ? 'light' : '3d', scene = null, viewGeneration = 0, sceneUnavailable = false, saveFailed = false;
  if (!lightOnly) {
    try { if (win.localStorage.getItem(modeKey) === 'light') view = 'light'; } catch {}
  }

  const shell = node('section', null, container, 'room-language');
  shell.dataset.activity = activity;
  const masthead = node('header', null, shell, 'room-language-heading');
  const titleGroup = node('div', null, masthead);
  const context = node('p', null, titleGroup, 'room-language-area');
  const title = node('h3', activityTitle, titleGroup);
  title.tabIndex = -1;
  const progress = node('p', null, masthead, 'room-language-progress');
  const stage = node('div', null, shell, 'room-language-stage');
  const stageHead = node('div', null, stage, 'room-language-stage-head');
  node('strong', '在场景里选择', stageHead);
  const controls = node('div', null, stageHead, 'room-language-view-tabs');
  const view3d = button('3D 场景', () => setView('3d'), controls);
  const viewLight = button('轻量场景', () => setView('light'), controls);
  controls.hidden = view3d.disabled = viewLight.disabled = lightOnly;
  const viewNote = node('p', '', stage, 'room-language-view-note');
  viewNote.hidden = true;
  viewNote.setAttribute('role', 'status');
  const viewport = node('div', null, stage, 'room-language-viewport');
  const options = node('div', null, stage, 'room-language-options');
  options.setAttribute('role', 'group');
  options.setAttribute('aria-label', '选择场景里的物品或动作');
  const tasks = node('aside', null, shell, 'room-language-task');
  const instruction = node('h4', null, tasks);
  const prompt = node('p', null, tasks, 'room-language-prompt');
  const speak = button('▶ 听英文指令', () => play(), tasks, 'room-language-listen');
  const help = node('div', null, tasks, 'room-language-help');
  const transcript = button('显示英文字幕', () => requestSupport(false), help);
  const hint = button('看中文提示', () => requestSupport(true), help);
  const words = node('p', '', tasks, 'room-language-transcript');
  words.lang = 'en';
  const cue = node('p', '', tasks, 'room-language-cue');
  const feedback = node('p', '', tasks, 'room-language-feedback');
  feedback.setAttribute('role', 'status');
  feedback.setAttribute('aria-live', 'polite');
  const next = button('下一步', () => nextStep(), tasks, 'room-language-next');
  const footer = node('footer', null, shell, 'room-language-footer');
  const saveNote = node('p', '', footer);
  saveNote.setAttribute('role','status');
  const saveAgain=button('再次保存进度',()=>{
    persist();updateSaveNote();
    if(!saveFailed){
      saveNote.textContent='练习进度已保存在这台设备。';
      if(ended())revealControl(resultTitle);else if(answered())revealControl(next);else revealControl(speak);
    }
  },footer);
  const lastReview=node('details',null,footer);
  let repeated=0;
  const done = node('div', null, shell, 'room-language-done');
  const resultTitle = node('h4', '任务完成', done);
  resultTitle.tabIndex = -1;
  const resultIntro = node('p', '', done);
  const brought = node('section',null,done,'room-word-focus');
  const focusId = new URLSearchParams(win.location?.hash?.slice(1)||'').get('roomWord');
  function showFocus(){
    brought.replaceChildren();
    const task = !old && roomWordFocus(focusId,activity,state.attemptId);
    brought.hidden=!task;
    if(!task)return;
    node('h5','刚学的词 · '+task.meaning,brought);
    node('p','再认一次，选出对应的英文。只在本机记录，不加分。',brought);
    const row=node('div',null,brought,'room-language-review-actions');
    const status=node('p','',brought,'room-story-feedback');
    status.setAttribute('role','status');
    const paint=()=>{
      const recall = state.recalls?.[task.id] || state.wordRecall;
      const same = recall?.id===task.id;
      for(const option of row.querySelectorAll('button')){
        option.disabled=!!(same&&recall.done);
        option.dataset.unavailable=String(option.disabled);
        option.dataset.correct=String(option.disabled&&option.textContent===task.spelling);
      }
      if(!same)return;
      status.textContent=recall.done?(recall.first?'第一遍就认出了 ':'改对了，读一遍 ')+task.spelling+'。':'再想想“'+task.meaning+'”怎么说。';
      if(saveFailed)status.textContent+=' 这次进度只保留在本页。';
    };
    for(const option of task.choices){
      const choice=button(option,()=>{
        if(disposed||!ended()||old||syncFromOtherTab())return;
        const previous=state.recalls?.[task.id] || state.wordRecall;
        const same=previous?.id===task.id;
        if(same&&previous.done)return;
        const done=task.spelling===option;
        const recall={id:task.id,first:!same&&done,done};
        const recalls={...(state.recalls||{})};
        if(state.wordRecall?.id)recalls[state.wordRecall.id]=state.wordRecall;
        recalls[task.id]=recall;
        state={...state,wordRecall:recall,recalls};
        persist();updateSaveNote();paint();
      },row);
      choice.lang='en';
    }
    paint();
  }
  const resultList = node('ul', null, done);
  resultList.setAttribute('aria-label', '听一听，再试着自己说');
  resultList.addEventListener('click', (event) => {
    const control = event.target.closest('button');
    const item = control?.closest('li');
    if (!item || !ended() || syncFromOtherTab()) return;
    if (control.hasAttribute('data-review-listen')) play(item);
    else if (control.hasAttribute('data-review-recall')) {
      const phrase = item.querySelector('[lang="en"]');
      revealPhrase(item, phrase.hidden);
      item.querySelector('[role="status"]').textContent = phrase.hidden ? '看中文，试着说一句英语。' : '';
    }
  }, listen);
  const finishActions = node('div', null, done, 'room-language-done-actions');
  button(closeLabel, () => onClose?.(), finishActions, 'room-language-listen');
  if (household) button(household.label, household.run, finishActions);
  if (onPostcard) button('做一张双语明信片', onPostcard, finishActions);
  const restart = button('再练一次', () => {
    if(syncFromOtherTab()||!canLeave())return;
    old=false;
    const previous=state.steps.map(item=>item.stepId);
    state = newState();
    if(previous.length)state.previous=previous;
    persist();
    resetStep();
    render();
    revealControl(speak);
  }, finishActions);

  const reading = node('details', null, done, 'room-language-reading');
  function playStory(text,control,status) {
    if(disposed||doc.hidden||!ended())return;
    stopAudio();
    const serial=audioSerial;
    const finish=ok=>{
      if(disposed||audioSerial!==serial)return;
      stopAudio();
      status.textContent=ok?'':'暂时没有可用的本机英语朗读，可以读英文或点开中文。';
    };
    try{
      const synth=win.speechSynthesis;
      const voice=synth?.getVoices().find(v=>v.localService===true&&/^en(?:[-_][a-z0-9]{1,8})*$/i.test(v.lang));
      if(!voice||!win.SpeechSynthesisUtterance)return finish(false);
      status.textContent='';storyControl=control;
      control.textContent='朗读中…';control.setAttribute('aria-busy','true');
      utterance=new win.SpeechSynthesisUtterance(text);
      utterance.voice=voice;utterance.lang=voice.lang;utterance.rate=.88;
      let started=false;
      utterance.onstart=()=>{started=true;};
      utterance.onend=()=>finish(started);
      utterance.onerror=()=>finish(false);
      audioTimer=win.setTimeout(()=>finish(false),16000);
      synth.speak(utterance);
    }catch{finish(false);}
  }
  reading.addEventListener('toggle',()=>{if(!reading.open&&storyControl)stopAudio();},listen);
  function showReading() {
    reading.replaceChildren();
    reading.open = false;
    const lines = ROOM_READ_ALONGS[activity];
    reading.hidden = !lines;
    if (!lines) return;
    node('summary', '和伙伴读个小故事', reading);
    node('p', '试着读给伙伴听，点英文可看中文。自由练习，不计成绩。', reading);
    const status=node('p','',null,'room-story-feedback');
    status.setAttribute('role','status');
    for (const [index,[text, meaning]] of lines.entries()) {
      const row=node('div',null,reading,'room-story-line');
      const hint = node('details', null, row);
      node('summary', text, hint).lang = 'en';
      node('p', meaning, hint);
      const listenLine=button('听故事',()=>playStory(text,listenLine,status),row);
      listenLine.setAttribute('aria-label','听故事第 '+(index+1)+' 句');
    }
    reading.append(status);
  }
  function persist() {
    if(!storageKey){saveFailed=true;return;}
    try{
      const storage=win.localStorage,raw=JSON.stringify(state),before=storage.getItem(storageKey);
      if(before!==lastSaved&&before!==raw){
        // This check also covers automatic progress writes after a failed save.
        // Never recreate an erased lesson or overwrite a different tab's work.
        divergent=true;saveFailed=true;return;
      }
      if(before!==raw)storage.setItem(storageKey,raw);
      if(storage.getItem(storageKey)!==raw)throw new Error();
      lastSaved=raw;divergent=false;saveFailed=false;
    }catch{saveFailed=true;}
  }
  function hasUnsentProgress(){
    return saveFailed&&Boolean(state.actionIndex||state.steps.length||state.firstMiss||state.assisted||state.previous?.length);
  }
  function canLeave(){
    if(!hasUnsentProgress())return true;
    const leave=win.confirm?.('这次练习的进度还没有保存在设备上。选择取消可以留下来再存一次。确定离开吗？');
    if(!leave){updateSaveNote();revealControl(saveAgain);}
    return Boolean(leave);
  }
  function updateSaveNote() {
    saveAgain.hidden=!saveFailed||!storageKey;
    saveNote.textContent = !saveFailed?'练习进度保存在这台设备。示范道具不消耗材料。':
      divergent?'另一页的进度已变化，本页不会覆盖它。请先核对。':
      storageKey?'进度只在本页，离开可能丢失。可腾出空间再保存。':'这是临时练习，离开后不会保留进度。';
    footer.dataset.unsaved=String(saveFailed);
    onSaveState?.(saveFailed?saveNote.textContent:'');
  }
  function emitEvidence() {
    const evidence = roomLessonEvidence(state, childId);
    if (!evidence||old||divergent||roomLessonExpired(state)) return;
    try { onEvidence?.(evidence); } catch { /* Reopening the completed attempt can send the same receipt again. */ }
  }
  function setView(nextView) {
    if (lightOnly || (nextView === '3d' && sceneUnavailable)) return;
    view = nextView;
    try { win.localStorage.setItem(modeKey, view); } catch {}
    showScene();
  }
  function disposeScene() {
    ++viewGeneration;
    scene?.dispose();
    scene = null;
    viewport.replaceChildren();
  }
  function fallBack() {
    sceneUnavailable = true;
    view = 'light';
    viewNote.textContent = '3D 暂不可用，下面的物品按钮仍可完成同一项任务。';
    viewNote.hidden = false;
    showScene();
  }
  function drawCurrentChoices() {
    const current = currentRoomLessonStep(state);
    if (!scene || !current) return;
    const { choices } = current.stages[state.actionIndex];
    scene.setChoices(choices, lesson.area ? activity : current.scene,
      [state.attemptId,state.stepIndex,state.actionIndex].join(':'));
    if (state.steps.length > state.stepIndex) scene.confirm(current.stages[state.actionIndex].correct, current.stepId);
  }
  function showScene() {
    view3d.setAttribute('aria-pressed', String(view === '3d'));
    viewLight.setAttribute('aria-pressed', String(view === 'light'));
    view3d.disabled = lightOnly || sceneUnavailable;
    if (sceneUnavailable) view3d.dataset.unavailable = 'true';
    else delete view3d.dataset.unavailable;
    shell.dataset.view = view;
    if (view !== '3d' || ended()) {
      viewport.hidden = true;
      disposeScene();
      return;
    }
    viewport.hidden = false;
    if (scene) return;
    const generation = ++viewGeneration;
    const canvas = node('canvas', null, viewport);
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', '3D 场景，下方物品按钮提供同样的操作');
    import('./room-language-scene.js').then(({ createRoomLessonScene }) => {
      if (disposed || generation !== viewGeneration) return;
      scene = createRoomLessonScene({ canvas, onPick: choose, onFallback: fallBack });
      if (!scene) return fallBack();
      drawCurrentChoices();
    }).catch(() => { if (!disposed && generation === viewGeneration) fallBack(); });
  }

  function ended() { return old || state.stepIndex >= lesson.steps.length; }
  function answered() { return state.steps.length > state.stepIndex; }
  function revealControl(control) {
    control.focus({ preventScroll: true });
    // Keep movement inside this panel. The underlying room never scrolls.
    const bounds = container.getBoundingClientRect?.(), rect = control.getBoundingClientRect?.();
    if (!bounds || !rect || !container.clientHeight) return;
    if (rect.bottom > bounds.bottom) container.scrollTop += rect.bottom - bounds.bottom + 10;
    else if (rect.top < bounds.top) container.scrollTop -= bounds.top - rect.top + 10;
  }
  function setAnswerFocus(preferredId) {
    for (const control of options.querySelectorAll('button')) {
      if (!control.disabled && (!preferredId || control.dataset.choice === preferredId)) {
        revealControl(control);
        break;
      }
    }
  }
  function refreshControls() {
    const current = currentRoomLessonStep(state);
    const disabled = !current || answered();
    for (const entry of options.querySelectorAll('button')) {
      entry.disabled = disabled || !ready;
      entry.dataset.unavailable = String(entry.disabled);
    }
    speak.disabled = !current;
    help.hidden = disabled;
    transcript.disabled = disabled;
    hint.disabled = disabled;
    transcript.textContent = showTranscript ? '收起英文字幕' : '显示英文字幕';
    hint.textContent = showCue ? '收起中文提示' : '看中文提示';
    transcript.setAttribute('aria-expanded', String(showTranscript));
    hint.setAttribute('aria-expanded', String(showCue));
    if (current && !disabled && ready && !state.actionIndex) prompt.textContent = '选出需要的物品，也可以再听一次。';
    transcript.dataset.unavailable = hint.dataset.unavailable = String(disabled);
    words.hidden = !showTranscript;
    cue.hidden = !showCue;
    next.hidden = !answered();
    next.textContent = state.stepIndex === lesson.steps.length - 1 ? '看任务小结' : '下一步';
  }

  function stopAudio() {
    ++audioSerial;
    if(storyControl){storyControl.textContent='听故事';storyControl.removeAttribute('aria-busy');storyControl=null;}
    if (playingReview) {
      const control = playingReview.querySelector('[data-review-listen]');
      control.textContent = '听这句';
      control.removeAttribute('aria-busy');
      playingReview = null;
    }
    win.clearTimeout(audioTimer);
    audioTimer = 0;
    if (audio) {
      audio.onended = audio.onerror = null;
      try { audio.pause(); } catch { /* Player was released by the device. */ }
      audio = null;
    }
    if (utterance) {
      utterance.onstart = utterance.onend = utterance.onerror = null;
      try { win.speechSynthesis?.cancel(); } catch { /* Ignore unavailable system voices. */ }
      utterance = null;
    }
    speak.textContent = ready ? '↻ 再听一次' : '▶ 听英文指令';
  }
  function restoreControls() {
    // Only an actual choice or a recorded hint proves that this step has
    // already started. A new step still requires audio or a deliberate hint.
    ready = !ended() && (state.actionIndex > 0 || state.firstMiss || state.assisted || answered());
    showTranscript = !ended() && state.assisted && state.transcriptVisible!==false;
    showCue = !ended() && state.assisted && state.cueVisible===true;
    speak.textContent = ready ? '↻ 再听一次' : '▶ 听英文指令';
  }
  function resetStep() {
    repeated=0;restoreControls();
    flash = null;
    stopAudio();
  }
  function audioFinished(serial) {
    if (disposed || serial !== audioSerial) return;
    if (playingReview) { stopAudio(); return; }
    ready = true;
    stopAudio();
    feedback.textContent = answered() ? '这个动作完成啦。'
      : state.actionIndex ? '继续完成这个动作。' : '听完了，选出需要的物品或动作。';
    refreshControls();
    if (doc.activeElement === speak) {
      if (answered()) revealControl(next);
      else setAnswerFocus();
    }
  }
  function requestSupport(chinese, fallback = false) {
    if (ended() || answered() || syncFromOtherTab()) return;
    if (!fallback && (chinese ? showCue : showTranscript)) {
      // The child can try without the visible prompt. Turning it off never
      // rewrites the first attempt as an independent answer.
      if (chinese) showCue = false;
      else showTranscript = false;
      state={...state,transcriptVisible:showTranscript,cueVisible:showCue};
      persist();updateSaveNote();
      feedback.textContent = showCue || showTranscript ? '可以接着选了。' : '试试看，还记得刚才的指令吗？';
      refreshControls();
      return;
    }
    if(chinese)showCue=true;
    else showTranscript=true;
    state={...markRoomLessonHint(state),transcriptVisible:showTranscript,cueVisible:showCue};
    persist();
    updateSaveNote();
    ready = true;
    stopAudio();
    feedback.textContent = fallback ? '暂时无法播放音频，可读字幕后继续。' : '提示已打开，可以继续选择。';
    refreshControls();
  }
  function revealPhrase(item, visible) {
    item.querySelector('[lang="en"]').hidden = !visible;
    const toggle = item.querySelector('[data-review-recall]');
    toggle.textContent = visible ? '遮住英文' : '看英文';
    toggle.setAttribute('aria-expanded', String(visible));
  }
  function play(review = null) {
    if (disposed || doc.hidden || syncFromOtherTab()) return;
    const record = review && ended() && state.steps.find(entry => entry.stepId === review.dataset.step);
    const current = record ? {stepId:record.stepId, ...ROOM_LESSON_STEPS[record.stepId]} : currentRoomLessonStep(state);
    if (!current || (review && !record)) return;
    stopAudio();
    const wasReady = ready;
    const serial = audioSerial;
    const showPlayer = () => {
      playingReview = review;
      if (review) {
        const control = review.querySelector('[data-review-listen]');
        review.querySelector('[role="status"]').textContent = '';
        control.setAttribute('aria-busy', 'true');
        control.textContent = '播放中…';
      } else speak.textContent = '正在播放…';
    };
    showPlayer();
    const fallback = () => {
      if (disposed || serial !== audioSerial) return;
      stopAudio();
      const pending = audioSerial;
      showPlayer();
      const speechFailed = () => {
        if (disposed || audioSerial !== pending) return;
        if (review) {
          stopAudio();
          review.querySelector('[role="status"]').textContent = review.querySelector('[lang="en"]').hidden?'暂时播不了。需要时可点“看英文”。':'暂时播不了，先读一读这句话吧。';
        } else if (wasReady || answered()) {
          ready = wasReady;
          stopAudio();
          feedback.textContent = answered() ? '暂时无法重听，这个动作已经完成啦。' : '暂时无法重听，可以继续完成任务。';
          refreshControls();
        } else requestSupport(false, true);
      };
      try {
        const synth = win.speechSynthesis;
        const voice = synth?.getVoices().find(entry =>
          entry.localService === true && /^en(?:[-_][a-z0-9]{1,8})*$/i.test(entry.lang));
        if (!voice || !win.SpeechSynthesisUtterance) { speechFailed(); return; }
        let started = false;
        utterance = new win.SpeechSynthesisUtterance(current.text);
        utterance.voice = voice;
        utterance.lang = voice.lang;
        utterance.rate = 0.88;
        utterance.onstart = () => { started = true; };
        utterance.onend = () => started ? audioFinished(pending) : speechFailed();
        utterance.onerror = speechFailed;
        audioTimer = win.setTimeout(speechFailed, 12000);
        synth.speak(utterance);
      } catch { speechFailed(); }
    };
    try {
      const src = new URL(`./assets/course-audio/room-${current.stepId}.mp3`, import.meta.url);
      audio = new win.Audio(src.href);
      audio.onended = () => audioFinished(serial);
      audio.onerror = fallback;
      audioTimer = win.setTimeout(fallback, 12000);
      Promise.resolve(audio.play()).catch(fallback);
    } catch { fallback(); }
  }

  function render() {
    const current = old ? null : currentRoomLessonStep(state);
    lastReview.hidden=!(current&&Array.isArray(state.previous)&&state.previous.length);
    lastReview.replaceChildren();
    if(!lastReview.hidden){
      node('summary','回顾上一轮句子（不计分）',lastReview);
      for(const id of state.previous.slice(0,lesson.steps.length)){
        if(!lesson.steps.includes(id))continue;
        const item=ROOM_LESSON_STEPS[id];node('p',item.text,lastReview).lang='en';node('p',item.meaning,lastReview);
      }
    }
    stage.hidden = tasks.hidden = !current;
    done.hidden = !!current;
    updateSaveNote();
    if (!current) {
      context.textContent = '学习成果';
      progress.textContent = state.steps.length + ' / ' + lesson.steps.length;
      restart.textContent=old?'开始新练习':'再练一次';
      resultTitle.textContent=old?'旧练习回顾':'任务完成';
      disposeScene();
      const independent = state.steps.filter(entry => entry.firstCorrect && !entry.assisted).length;
      const hints = state.steps.filter(entry => entry.assisted).length;
      const retries = state.steps.length - independent - hints;
      resultIntro.textContent = [
        '完成 ' + state.steps.length + ' 步',
        independent && '独立首答正确 ' + independent + ' 步',
        retries && '自己改对 ' + retries + ' 步',
        hints && '借提示完成 ' + hints + ' 步',
      ].filter(Boolean).join(' · ');
      resultList.replaceChildren();
      state.steps.forEach(({ stepId, firstCorrect, assisted }, index) => {
        const task = ROOM_LESSON_STEPS[stepId];
        const item = node('li', null, resultList, 'room-language-review');
        item.dataset.step = stepId;
        const badge = node('small', (index + 1) + '  ·  ' + (firstCorrect ? '一次选对' : '重试后答对') +
          (assisted ? ' · 用过提示' : ' · 无提示'), item);
        badge.dataset.support = assisted ? 'hint' : 'self';
        const entry = node('strong', task.text, item);
        entry.lang = 'en';
        node('p', task.meaning, item);
        const actions = node('div', null, item, 'room-language-review-actions');
        const hear = node('button', '听这句', actions);
        hear.type = 'button';
        hear.dataset.reviewListen = '';
        hear.setAttribute('aria-label', '听这句，第 ' + (index + 1) + ' 句');
        const recall = node('button', '遮住英文', actions);
        recall.type = 'button';
        recall.dataset.reviewRecall = '';
        recall.setAttribute('aria-expanded','true');
        node('p', '', item, 'room-language-review-status').setAttribute('role','status');
      });
      if(old){
        resultIntro.textContent='这组练习开始已超过 90 天，仅供回顾，不会重复记入周报。请开始新练习。';
        if(!saveFailed)saveNote.textContent='已做过的句子可以继续听读。';
      }
      showFocus();
      showReading();
      onProgress?.(old?'expired':'complete');
      return;
    }
    onProgress?.(answered() ? 'answered' : ready ? 'continue' : 'active');
    context.textContent = AREAS[current.scene] || current.scene;
    progress.textContent = '第 ' + (state.stepIndex + 1) + ' / ' + lesson.steps.length + ' 步';
    instruction.textContent = current.stages.length > 1 ? '听指令，完成两次选择' : '听指令，在场景里做一做';
    prompt.textContent = !state.actionIndex
      ? '先听一次，再点场景里的物品。'
      : current.stepId === 'water' ? '水壶选好了，接着选要照顾的花坛。' : '尺子准备好了，比较两株植物。';
    if (state.actionIndex) instruction.textContent = '完成第二次选择';
    if (answered()) {
      instruction.textContent = '动作完成';
      prompt.textContent = current.meaning;
    }
    words.textContent = current.text;
    cue.textContent = current.cue;
    if (answered()) { showTranscript = true; showCue = false; }
    feedback.textContent = answered() ? '这个动作完成啦。' : '';
    const { choices, correct } = current.stages[state.actionIndex];
    options.replaceChildren();
    for (const choice of choices) {
      const choiceButton = button('', () => choose(choice.id), options, 'room-language-choice');
      choiceButton.dataset.choice = choice.id;
      choiceButton.dataset.feedback = answered() && choice.id === correct ? 'correct' : choice.id === flash ? 'retry' : '';
      const icon = node('span', choice.icon, choiceButton, 'room-language-choice-icon');
      icon.setAttribute('aria-hidden', 'true');
      const optionName = node('span', choice.label, choiceButton);
      if (/^[a-zA-Z]/.test(choice.label)) optionName.lang = 'en';
    }
    refreshControls();
    if (!scene && view === '3d' && viewport.childElementCount) disposeScene();
    showScene();
    drawCurrentChoices();
  }

  function syncFromOtherTab() {
    if(!old&&roomLessonExpired(state)){old=true;resetStep();render();return true;}
    if (saveFailed) return false;
    const latest = loadState();
    if (!latest || JSON.stringify(latest) === JSON.stringify(state)) return false;
    state=latest;
    try{lastSaved=win.localStorage.getItem(storageKey);}catch{saveFailed=true;}
    old=roomLessonExpired(state);
    resetStep();
    render();
    if (!ended()) feedback.textContent = '已读取这个设备上更新的练习进度。';
    return true;
  }
  function choose(choiceId) {
    if (disposed || ended() || answered() || !ready || syncFromOtherTab()) return;
    const { state: updated, result } = answerRoomLesson(state, choiceId);
    if (result === 'ignored') return;
    if (audio || utterance) stopAudio();
    state = updated;
    persist();
    flash = result === 'try-again' ? choiceId : null;
    render();
    if (result === 'try-again') {
      repeated++;
      const current=currentRoomLessonStep(state);
      feedback.textContent=repeated>1
        ? '还没选对。点“看中文提示”分步试一试，或重听指令。'
        : current.stages.length===1?'先别急。可以重听指令，再选一次。':state.actionIndex?'工具已选好，请再看看要操作的对象。':'先找找该用哪件工具。';
      setAnswerFocus(choiceId);
    } else if (result === 'next-action') {
      repeated=0;feedback.textContent = '工具选对了，接着完成动作。';
      setAnswerFocus();
    } else {
      revealControl(next);
    }
  }
  function nextStep() {
    if (syncFromOtherTab()) return;
    const updated = advanceRoomLesson(state, Date.now());
    if (updated === state) return;
    state = updated;
    persist();
    resetStep();
    render();
    if (ended()) {
      emitEvidence();
      revealControl(resultTitle);
    } else revealControl(speak);
  }

  doc.addEventListener('visibilitychange', () => { if (doc.hidden) stopAudio(); }, listen);
  win.addEventListener('beforeunload',event=>{
    if(hasUnsentProgress()){event.preventDefault();event.returnValue='';}
  },listen);
  win.addEventListener('storage',event=>{
    if(event.key!==storageKey&&event.key!==null)return;
    if(event.newValue===null&&lastSaved!==null){
      divergent=true;saveFailed=true;updateSaveNote();return;
    }
    syncFromOtherTab();
  },listen);
  persist();
  restoreControls();
  render();
  if (ended()) emitEvidence();
  return {
    canLeave,
    dispose() {
      if (disposed) return;
      disposed = true;
      stopAudio();
      disposeScene();
      abort.abort();
      shell.remove();
    },
  };
}
