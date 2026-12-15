/** Resolve focus in the room's own document or shadow tree. */
export function activeElementFor(root){
  const tree=root?.getRootNode?.();let active=tree?.activeElement||root?.ownerDocument?.activeElement||null;
  while(active?.shadowRoot?.activeElement)active=active.shadowRoot.activeElement;
  return active;
}
// Confirming an IME candidate must not also submit, escape or switch panels.
// Some mobile keyboards mark composition with the legacy key code only.
export function typingCandidate(event){
  return event.isComposing || event.keyCode === 229;
}
/** Hit-testing must use the same shadow tree as the canvas. */
export function elementAtPointFor(root,x,y){
  const tree=root?.getRootNode?.(),scope=typeof tree?.elementFromPoint==='function'?tree:root?.ownerDocument;
  return scope?.elementFromPoint?.(x,y)||null;
}
