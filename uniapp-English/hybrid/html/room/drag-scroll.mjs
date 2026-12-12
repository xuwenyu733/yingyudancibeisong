// Mouse support for the mobile preview. Touch, pen, wheel and keyboard scrolling
// stay native, including momentum and pinch zoom. Never pan the 3D scene here.
export function installDragScroll(doc, { mobileOnly = false, panelsOnly = false } = {}) {
  const win = doc.defaultView;
  const mobile = win.matchMedia('(max-width: 960px), (pointer: coarse)');
  const events = new win.AbortController();
  const listener = { capture: true, signal: events.signal };
  const excluded = 'input,textarea,select,[contenteditable],[role="slider"],uni-input,uni-textarea,uni-slider,uni-picker-view,uni-tabbar,.nav,iframe,canvas,video,.room-page,.storage-strip,[draggable="true"]';
  let press = null;
  let skipClick = false;

  function scrollTarget(target) {
    for (let el = target; el && el !== doc.body; el = el.parentElement) {
      const style = win.getComputedStyle(el);
      if (/^(auto|scroll)$/.test(style.overflowY)) {
        if (el.scrollHeight > el.clientHeight + 1) return el;
        if (style.overscrollBehaviorY === 'contain') return null;
      }
      if (style.position === 'fixed' || el.matches('[aria-modal="true"]')) return null;
    }
    const page = doc.scrollingElement;
    if (panelsOnly || !page || page.scrollHeight <= page.clientHeight + 1) return null;
    return [page, doc.body].some(el => /^(hidden|clip)$/.test(win.getComputedStyle(el).overflowY)) ? null : page;
  }

  function cancel() {
    const active = press;
    press = null;
    if (active?.scroller.hasPointerCapture?.(active.id)) active.scroller.releasePointerCapture(active.id);
  }

  doc.addEventListener('pointerdown', e => {
    skipClick = false;
    cancel();
    if (e.pointerType !== 'mouse' || !e.isPrimary || e.button !== 0 || e.defaultPrevented ||
        e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || (mobileOnly && !mobile.matches)) return;
    const target = e.target;
    if (!(target instanceof win.Element) || target.closest(excluded) || target.isContentEditable) return;
    const scroller = scrollTarget(target);
    if (!scroller) return;
    press = { id:e.pointerId, scroller, y:e.clientY, x:e.clientX, top:scroller.scrollTop, dragging:false };
  }, listener);
  for (const type of ['selectstart','dragstart']) {
    doc.addEventListener(type, e => { if (press) e.preventDefault(); }, listener);
  }
  doc.addEventListener('pointermove', e => {
    if (!press || e.pointerId !== press.id) return;
    const { scroller, top, x, y } = press;
    if (!(e.buttons & 1) || !scroller.isConnected) return cancel();
    const dy = e.clientY - y;
    if (!press.dragging) {
      if (Math.abs(dy) < 7 || Math.abs(dy) < Math.abs(e.clientX - x)) return;
      press.dragging = true;
      try { scroller.setPointerCapture(e.pointerId); } catch { /* still tracking inside document */ }
    }
    e.preventDefault();
    scroller.scrollTop = top - dy;
  }, listener);
  doc.addEventListener('pointerup', e => {
    if (press?.id !== e.pointerId) return;
    skipClick = press.dragging;
    cancel();
  }, listener);
  // A drag ending over a button must not submit an answer or buy an item.
  // The next real pointerdown clears the flag. Keyboard-generated clicks have detail=0.
  doc.addEventListener('click', e => {
    if (!skipClick || !e.detail) return;
    skipClick = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, listener);
  for (const type of ['pointercancel','lostpointercapture']) {
    doc.addEventListener(type, e => { if (press?.id === e.pointerId) cancel(); }, listener);
  }
  // A focused button blurs when a drag starts elsewhere. Only window blur cancels it.
  for (const type of ['blur','pagehide','hashchange','popstate']) win.addEventListener(type, cancel, { signal:events.signal });
  return () => { cancel(); events.abort(); };
}
