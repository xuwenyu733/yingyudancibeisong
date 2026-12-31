const restrictions=new WeakMap();
const lifeScopes=new WeakMap();

// Only the real panel that owns the activity may advance its tutorial. Never
// attach a household storage key to a window event's public detail object.
export function notifyLifeSuccess(win,type,scope){
 const event=new win.CustomEvent('room-life-success',{detail:{type}});
 if(scope)lifeScopes.set(event,scope);
 try{win.dispatchEvent(event);}finally{lifeScopes.delete(event);}
}
export function matchesLifeSuccess(event,scope){
 return Boolean(scope)&&lifeScopes.get(event)===scope;
}

/** Coordinate room controls across foreground, overlays and async commands. */
export function setRoomInteractivity(doc,api,source,restricted){
 let locks=doc&&restrictions.get(doc);
 if(doc&&!locks){locks=new Set();restrictions.set(doc,locks);}
 if(restricted)locks?.add(source);else locks?.delete(source);
 const lifecycle=locks?.has('availability')||doc?.documentElement?.dataset?.roomPortrait==='true'||
  Boolean(doc?.visibilityState&&doc.visibilityState!=='visible');
 const lifeOpen=locks?.has('life')||!!doc?.querySelector?.('.room-life-shade:not([hidden])');
 const inactive=!!(lifecycle||lifeOpen);
 const locked=inactive||!!locks?.has('economy')||!!locks?.has('graphics')||(!doc&&restricted);
 const app=doc?.getElementById?.('app');
 if(app)app.inert=locked;
 api?.setPresentationPaused?.(locked||!!doc?.querySelector?.('.room-shop[data-open="true"]'));
 return inactive;
}
