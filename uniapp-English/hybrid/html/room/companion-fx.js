/** Non-blocking UI feedback. All copy uses textContent; nothing is uploaded. */
export function createCompanionFx({root,doc,onSound=()=>{},getOwner=()=>'',reducedMotion=false}){
  const win=doc.defaultView,host=root||doc.createElement('div');let disposed=false,timer=0,celebrateTimer=0,activeKind=null;
  const bubble=doc.createElement('div');bubble.className='companion-bubble';bubble.setAttribute('role','status');bubble.hidden=true;
  const overlay=doc.createElement('div');overlay.className='companion-celebration';overlay.setAttribute('aria-live','polite');overlay.hidden=true;overlay.style.pointerEvents='none';
  host.append(bubble,overlay);
  function say(text,duration=4200){if(disposed)return;win.clearTimeout(timer);bubble.textContent=String(text).replaceAll('{owner}',getOwner()||'小主人');bubble.hidden=false;timer=win.setTimeout(()=>{bubble.hidden=true;},duration);}
  function celebrate({name='新成就',kind='badge',image=null}={}){if(disposed||!overlay.hidden&&activeKind==='badge'&&kind==='checkin')return;activeKind=kind;win.clearTimeout(celebrateTimer);overlay.replaceChildren();overlay.hidden=false;overlay.dataset.kind=kind;const card=doc.createElement('div');card.className='companion-celebration__card';const icon=doc.createElement(image?'img':'div');icon.className='companion-celebration__badge';if(image){icon.src=image;icon.alt=name;}else icon.textContent=kind==='checkin'?'✓':kind==='party'?'🎉':'✦';const small=doc.createElement('p');small.textContent=kind==='checkin'?'今天的努力，盖章收藏！':kind==='party'?'小屋的小派对开始啦！':'叮！你点亮了新成就';const title=doc.createElement('strong');title.textContent=name;card.append(icon,small,title);overlay.append(card);const palette=kind==='party'?['#f4b8c8','#bddccb','#f7d987','#c3b8ed','#aacfe5','#ffd6a5','#a0e7e5']:['#f4b8c8','#bddccb','#f7d987','#c3b8ed','#aacfe5'];if(!reducedMotion)for(let i=0;i<(kind==='party'?60:42);i++){const piece=doc.createElement('i');piece.style.setProperty('--x',`${(i*37)%100}%`);piece.style.setProperty('--r',`${i*43}deg`);piece.style.setProperty('--d',`${(i%7)*.09}s`);piece.style.background=palette[i%palette.length];overlay.append(piece);}onSound(kind==='checkin'?'checkin':kind==='party'?'cheer':'badge');celebrateTimer=win.setTimeout(()=>{overlay.hidden=true;overlay.replaceChildren();activeKind=null;},kind==='checkin'?1800:kind==='party'?3600:3200);}
  function setReducedMotion(value){
    reducedMotion=value;
    if(value)for(const piece of Array.from(overlay.children).slice(1))piece.remove();
  }
  return {say,celebrate,setReducedMotion,dispose(){disposed=true;win.clearTimeout(timer);win.clearTimeout(celebrateTimer);bubble.remove();overlay.remove();}};
}
