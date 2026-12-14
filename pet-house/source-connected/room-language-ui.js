import { createRequestId } from './request-id.mjs';
import {
  ROOM_LESSONS, ROOM_LESSON_STEPS, advanceRoomLesson, answerRoomLesson, createRoomLessonState, currentRoomLessonStep,
  isRoomLesson, markRoomLessonHint, parseRoomLessonState, roomLessonEvidence, roomLessonKey,
} from './room-language-lesson.mjs';

const AREAS = { garden: '示范花园', kitchen: '小屋厨房', lab: '科学观察台', balcony: '新场景 · 小阳台' };

export function createRoomLanguageView({
  container, activity, accountKey, childId, onEvidence, onClose, household, onPostcard,
  lightOnly = false, closeLabel = '回到小屋',
}) {
  if (!isRoomLesson(activity)) throw new TypeError('Unknown room language task');
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  const storageKey = roomLessonKey(accountKey, activity);
  const modeKey = 'word-quest-room-lesson-view';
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
  let state = loadState() || newState();
  let audio = null, utterance = null, audioTimer = 0, audioSerial = 0;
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
  const done = node('div', null, shell, 'room-language-done');
  const resultTitle = node('h4', '任务完成', done);
  resultTitle.tabIndex = -1;
  const resultIntro = node('p', '', done);
  const resultList = node('ul', null, done);
  const finishActions = node('div', null, done, 'room-language-done-actions');
  button(closeLabel, () => onClose?.(), finishActions, 'room-language-listen');
  if (household) button(household.label, household.run, finishActions);
  if (onPostcard) button('做一张双语明信片', onPostcard, finishActions);
  button('再练一次', () => {
    state = newState();
    persist();
    resetStep();
    render();
    revealControl(speak);
  }, finishActions);

  function persist() {
    if (!storageKey) { saveFailed = true; return; }
    try { win.localStorage.setItem(storageKey, JSON.stringify(state)); saveFailed = false; }
    catch { saveFailed = true; }
  }
  function updateSaveNote() {
    saveNote.textContent = saveFailed
      ? '当前设备无法保存进度，关闭前请先完成。'
      : '练习进度保存在这台设备。示范道具不消耗材料。';
  }
  function emitEvidence() {
    const evidence = roomLessonEvidence(state, childId);
    if (!evidence) return;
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
    scene.setChoices(choices, lesson.area ? activity : current.scene);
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
    if (scene) { scene.draw(); return; }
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

  function ended() { return state.stepIndex >= lesson.steps.length; }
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
    transcript.disabled = disabled;
    hint.disabled = disabled;
    transcript.dataset.unavailable = hint.dataset.unavailable = String(disabled);
    words.hidden = !showTranscript;
    cue.hidden = !showCue;
    next.hidden = !answered();
    next.textContent = state.stepIndex === lesson.steps.length - 1 ? '看任务小结' : '下一步';
  }

  function stopAudio() {
    ++audioSerial;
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
  function resetStep() {
    ready = false;
    showTranscript = showCue = false;
    flash = null;
    stopAudio();
  }
  function audioFinished(serial) {
    if (disposed || serial !== audioSerial) return;
    ready = true;
    stopAudio();
    feedback.textContent = state.actionIndex ? '继续完成这个动作。' : '听完了，选出需要的物品或动作。';
    refreshControls();
    if (doc.activeElement === speak) setAnswerFocus();
  }
  function requestSupport(chinese, fallback = false) {
    if (ended() || answered() || syncFromOtherTab()) return;
    state = markRoomLessonHint(state);
    persist();
    updateSaveNote();
    showTranscript = true;
    showCue ||= chinese;
    ready = true;
    stopAudio();
    feedback.textContent = fallback ? '暂时无法播放音频，可读字幕后继续。' : '提示已打开，可以继续选择。';
    refreshControls();
  }
  function play() {
    const current = currentRoomLessonStep(state);
    if (!current || doc.hidden) return;
    stopAudio();
    const wasReady = ready;
    const serial = audioSerial;
    speak.textContent = '正在播放…';
    const fallback = () => {
      if (disposed || serial !== audioSerial) return;
      stopAudio();
      const pending = audioSerial;
      const speechFailed = () => {
        if (disposed || audioSerial !== pending) return;
        if (wasReady || answered()) {
          ready = wasReady;
          stopAudio();
          feedback.textContent = '暂时无法重听，可以继续完成任务。';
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
        speak.textContent = '正在播放…';
        audioTimer = win.setTimeout(speechFailed, 12000);
        synth.speak(utterance);
      } catch { speechFailed(); }
    };
    try {
      const src = new URL('./assets/course-audio/room-' + current.stepId + '.mp3', import.meta.url);
      audio = new win.Audio(src.href);
      audio.onended = () => audioFinished(serial);
      audio.onerror = fallback;
      audioTimer = win.setTimeout(fallback, 12000);
      Promise.resolve(audio.play()).catch(fallback);
    } catch { fallback(); }
  }

  function render() {
    const current = currentRoomLessonStep(state);
    stage.hidden = tasks.hidden = !current;
    done.hidden = !!current;
    updateSaveNote();
    if (!current) {
      context.textContent = '学习成果';
      progress.textContent = lesson.steps.length + ' / ' + lesson.steps.length;
      if (scene) disposeScene();
      const independent = state.steps.filter((entry) => entry.firstCorrect && !entry.assisted).length;
      resultIntro.textContent = '独立首答 ' + independent + ' / ' + state.steps.length + ' 项。';
      resultList.replaceChildren();
      state.steps.forEach(({ stepId, firstCorrect, assisted }, index) => {
        const item = node('li', null, resultList);
        const entry = node('span', index + 1 + '. ' + ROOM_LESSON_STEPS[stepId].text, item);
        entry.lang = 'en';
        node('small', (firstCorrect ? '首答正确' : '重试后正确') + (assisted ? ' · 用过提示' : ' · 无提示'), item);
      });
      return;
    }
    context.textContent = AREAS[current.scene] || current.scene;
    progress.textContent = '第 ' + (state.stepIndex + 1) + ' / ' + lesson.steps.length + ' 步';
    instruction.textContent = current.stages.length > 1 ? '听指令，完成两次选择' : '听指令，在场景里做一做';
    prompt.textContent = !state.actionIndex
      ? '先听一次，再点场景里的物品。'
      : current.stepId === 'water' ? '接下来，选要照顾的花坛。' : '尺子准备好了，比较两株植物。';
    words.textContent = current.text;
    cue.textContent = current.cue;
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
    if (saveFailed) return false;
    const latest = loadState();
    if (!latest || JSON.stringify(latest) === JSON.stringify(state)) return false;
    state = latest;
    resetStep();
    render();
    if (!ended()) feedback.textContent = '已读取这个设备上更新的练习进度。';
    return true;
  }
  function choose(choiceId) {
    if (disposed || ended() || answered() || !ready || syncFromOtherTab()) return;
    const { state: updated, result } = answerRoomLesson(state, choiceId);
    if (result === 'ignored') return;
    state = updated;
    persist();
    flash = result === 'try-again' ? choiceId : null;
    render();
    if (result === 'try-again') {
      feedback.textContent = '先别急。可以重听指令，再选一次。';
      setAnswerFocus(choiceId);
    } else if (result === 'next-action') {
      feedback.textContent = '工具选对了，接着完成动作。';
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
  win.addEventListener('storage', (event) => { if (event.key === storageKey) syncFromOtherTab(); }, listen);
  persist();
  render();
  if (ended()) emitEvidence();
  return {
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
