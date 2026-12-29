// Only count intervals between practice actions in the same foreground draft.
// No wall-clock timestamp survives a reload. Pauses and long idle gaps cannot
// turn a saved lesson into hours of study time.
export interface TimedDraft {
  activeMilliseconds?: number;
  waitingForSync?: boolean;
}

const maxSessionMs = 4 * 60 * 60 * 1000;
// Use a conservative cap when the screen stays open between two actions.
const maxGapMs = 60 * 1000;

function savedMs(draft: TimedDraft) {
  const n = draft.activeMilliseconds;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? Math.min(maxSessionMs, n) : 0;
}

export function practiceSeconds(draft: TimedDraft) {
  return Math.floor(savedMs(draft) / 1000);
}

export function createPracticeTimer(now = () => typeof performance !== 'undefined' && typeof performance.now === 'function'
  ? performance.now() : Date.now()) {
  let current: TimedDraft | undefined;
  let last = 0;
  function mark(draft: TimedDraft | null, visible = true) {
    const time = now();
    if (current && current === draft && !current.waitingForSync) {
      const gap = Math.floor(time - last);
      if (gap > 0) current.activeMilliseconds = Math.min(maxSessionMs, savedMs(current) + Math.min(gap, maxGapMs));
    }
    current = visible && draft && !draft.waitingForSync ? draft : undefined;
    last = time;
  }
  return { mark };
}
