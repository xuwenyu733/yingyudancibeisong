import {createDrawingHistory,drawFurnitureDrawing,validateFurnitureDrawing,DRAWING_LIMITS} from './drawing.mjs';

/** A furniture-specific draft remains here until saved or explicitly discarded. */
export function createFurnitureDrawingEditor({root,onSave,onDirtyChange}={}){
  const doc=root.ownerDocument,win=doc.defaultView,events=new win.AbortController(),listen={signal:events.signal};
  const el=(tag,cls,text,parent=root)=>{const node=doc.createElement(tag);if(tag==='button')node.type='button';if(cls)node.className=cls;if(text!==undefined)node.textContent=text;parent.append(node);return node;};
  const section=el('section','companion-drawing');section.setAttribute('aria-label','自由手绘小画室');
  el('h4','','给这件家具画一张小作品',section);el('p','companion-help','用手指或画笔自由画；透明的地方会露出家具本来的样子。保存后才会贴到家具上。',section);
  const toolbar=el('div','companion-drawing-tools',undefined,section),brush=el('button','','画笔',toolbar),eraser=el('button','','橡皮',toolbar);
  const colorLabel=el('label','','颜色',toolbar),color=el('input','',undefined,colorLabel);color.type='color';color.value='#e38eaa';color.setAttribute('aria-label','画笔颜色');
  const sizeLabel=el('label','','粗细',toolbar),size=el('input','',undefined,sizeLabel);size.type='range';size.min='2';size.max='48';size.step='1';size.value='10';size.setAttribute('aria-label','画笔粗细');
  const canvas=el('canvas','companion-drawing-paper',undefined,section);canvas.width=512;canvas.height=320;canvas.tabIndex=0;canvas.setAttribute('aria-label','家具手绘画纸');canvas.setAttribute('role','group');
  canvas.setAttribute('aria-description','方向键移动，空格落笔或抬笔，回车画一个点，Ctrl 加 Z 撤销。');
  const cursor={x:.5,y:.5};let drawingByKey=false;
  const strokeInfo=el('small','companion-help','键盘可用方向键移动，空格落笔或抬笔，回车点画。',section);
  strokeInfo.setAttribute('role','status');
  const actions=el('div','companion-drawing-actions',undefined,section),undo=el('button','','撤销一笔',actions),redo=el('button','','重做一笔',actions),clear=el('button','','清空画纸',actions),discard=el('button','','放弃未保存手绘',actions);
  const save=el('button','companion-primary','保存手绘作品',section),status=el('p','companion-drawing-status','选一件家具，画出自己的喜欢吧～',section);status.setAttribute('role','status');
  let ctx=null;try{ctx=canvas.getContext?.('2d')||null;}catch{}
  let history=createDrawingHistory(),baseline=JSON.stringify(history.value),target='',targetName='',tool='brush',active=null,saving=false,disposed=false,lastDirty=null;
  const say=text=>{status.textContent=text;},isDirty=()=>JSON.stringify(history.value)!==baseline;
  function publishDirty(){const next=!!active||isDirty();if(lastDirty===next)return;lastDirty=next;try{onDirtyChange?.(next);}catch{/* A host observer must not discard the draft. */}}
  function controls(){publishDirty();const locked=disposed||saving||!target||!ctx;for(const node of [brush,eraser,color,size,clear,save])node.disabled=locked;undo.disabled=locked||!history.canUndo;redo.disabled=locked||!history.canRedo;discard.disabled=locked||!isDirty();save.disabled=locked||!isDirty();brush.setAttribute('aria-pressed',String(tool==='brush'));eraser.setAttribute('aria-pressed',String(tool==='eraser'));canvas.setAttribute('aria-disabled',String(locked));}
  function render(){if(ctx)drawFurnitureDrawing(ctx,active?{version:1,strokes:[...history.value.strokes,active.stroke]}:history.value,canvas.width,canvas.height);controls();}
  let frame=0;
  // Pointer events already supply ordered samples. Draw only the new segment
  // until the stroke ends, when the canonical vector drawing is rendered once.
  function appendPoint(next){
    const {stroke,count}=active;
    if(count+stroke.points.length>=DRAWING_LIMITS.points){active.truncated=true;say('已达到画纸容量，后续线条无法记录。请抬笔并撤销或整理。');return;}
    const last=stroke.points.at(-1);if(Math.hypot(next[0]-last[0],next[1]-last[1])<.002)return;
    stroke.points.push(next);
    if(frame)return;
    const current=active;
    const draw=()=>{
      frame=0;if(disposed||current!==active)return;
      const start=current.painted??0,points=stroke.points.slice(start);
      current.painted=stroke.points.length-1;
      if(points.length>1)drawFurnitureDrawing(ctx,{version:1,strokes:[{...stroke,points}]},canvas.width,canvas.height,true);
    };
    if(win.requestAnimationFrame)frame=win.requestAnimationFrame(draw);else draw();
  }
  function endCapture(){if(frame)win.cancelAnimationFrame(frame);frame=0;drawingByKey=false;if(!active)return;try{canvas.releasePointerCapture?.(active.id);}catch{}active=null;}
  function point(event){const rect=canvas.getBoundingClientRect();return [Math.max(0,Math.min(1,(event.clientX-rect.left)/Math.max(1,rect.width))),Math.max(0,Math.min(1,(event.clientY-rect.top)/Math.max(1,rect.height)))].map(n=>Math.round(n*10000)/10000);}
  canvas.addEventListener('pointerdown',event=>{
    if(disposed||saving||!target||!ctx||active||event.button>0)return;
    event.preventDefault();if(tool==='eraser'&&!history.value.strokes.some(s=>s.tool==='brush')){say('画纸还是空的，先用画笔画一笔吧。');return;}if(history.value.strokes.length>=DRAWING_LIMITS.strokes){say('这张画已经有64笔啦，可以撤销一笔再画～');return;}
    const count=history.value.strokes.reduce((n,s)=>n+s.points.length,0);if(count>=DRAWING_LIMITS.points){say('画纸的线条已经满啦，可以撤销几笔再画～');return;}
    active={id:event.pointerId,count,stroke:{tool,color:color.value,size:Math.round(Math.max(.002,Math.min(.16,Number(size.value)/320))*10000)/10000,points:[point(event)]}};
    try{canvas.setPointerCapture?.(event.pointerId);}catch{}render();
  },listen);
  canvas.addEventListener('pointermove',event=>{
    if(!active||active.id!==event.pointerId)return;event.preventDefault();const eventsToDraw=event.getCoalescedEvents?.();
    for(const sample of eventsToDraw?.length?eventsToDraw:[event])appendPoint(point(sample));
  },listen);
  function finish(event){if(!active||event.pointerId!==active.id)return;event.preventDefault();if(Number.isFinite(event.clientX)&&Number.isFinite(event.clientY))appendPoint(point(event));const {stroke,truncated}=active;endCapture();try{history.push(stroke);say(truncated?'画纸已满，超出部分未记录，请检查后再保存。':`「${targetName}」有新的小作品，记得保存呀～`);}catch(error){say(error.message);}render();}
  canvas.addEventListener('pointerup',finish,listen);canvas.addEventListener('pointercancel',event=>{if(active?.id===event.pointerId){endCapture();say('这一笔先收回，前面的作品还在～');render();}},listen);
  canvas.addEventListener('lostpointercapture',event=>{if(active?.id===event.pointerId){endCapture();render();}},listen);
  for(const [button,next]of [[brush,'brush'],[eraser,'eraser']])button.addEventListener('click',()=>{tool=next;controls();},listen);
  undo.addEventListener('click',()=>{if(saving)return;endCapture();history.undo();say('撤销好啦，也可以重做～');render();},listen);redo.addEventListener('click',()=>{if(saving)return;endCapture();history.redo();say('这一笔回来啦～');render();},listen);
  clear.addEventListener('click',()=>{if(saving)return;endCapture();history.clear();say('画纸清空了，按撤销还能找回来～');render();},listen);
  discard.addEventListener('click',()=>{if(saving||(win.confirm&&!win.confirm('放弃还没有保存的手绘并回到上次保存的版本？')))return;endCapture();history=createDrawingHistory(JSON.parse(baseline));say('回到上一次保存的手绘啦，可以换家具了～');render();},listen);
  async function saveDraft(){
    if(disposed||saving||active||!target||!isDirty())return false;
    const id=target,drawing=history.value;saving=true;controls();say('正在把小作品贴上家具…');
    try{const result=await onSave?.(id,drawing);if(disposed)return false;if(result?.ok===false||result===false||result==null){say(result?.message||'这次没有存好，草稿还在，再试一次吧～');return false;}baseline=JSON.stringify(drawing);say('作品保存好啦！关上手册就能看到～');return true;}
    catch{if(!disposed)say('刚才没有存好，草稿还在，再试一次吧～');return false;}
    finally{saving=false;if(!disposed)controls();}
  }
  save.addEventListener('click',saveDraft,listen);
  canvas.addEventListener('keydown',event=>{
    if(saving||disposed||!target||!ctx||event.ctrlKey||event.metaKey||active&&!drawingByKey)return;
    const step=event.shiftKey?.1:.025, arrows={ArrowUp:[0,-step],ArrowDown:[0,step],ArrowLeft:[-step,0],ArrowRight:[step,0]};
    if(Object.hasOwn(arrows,event.key)){
      event.preventDefault();event.stopPropagation();
      const [dx,dy]=arrows[event.key];
      cursor.x=Math.min(1,Math.max(0,cursor.x+dx));cursor.y=Math.min(1,Math.max(0,cursor.y+dy));
      if(drawingByKey)appendPoint([cursor.x,cursor.y]);
      strokeInfo.textContent=(drawingByKey?'落笔中':'光标')+' 横向 '+Math.round(cursor.x*100)+'%，纵向 '+Math.round(cursor.y*100)+'%';
    }else if(event.key===' '||event.key==='Enter'){
      event.preventDefault();event.stopPropagation();if(event.repeat)return;
      if(!drawingByKey){
        if(history.value.strokes.length>=DRAWING_LIMITS.strokes||tool==='eraser'&&!history.value.strokes.length)return say('画纸已满或没有可擦的内容。');
        const count=history.value.strokes.reduce((n,s)=>n+s.points.length,0);if(count>=DRAWING_LIMITS.points)return say('画纸的线条已经满啦。');
        drawingByKey=true;active={id:-1,count,stroke:{tool,color:color.value,size:Number(size.value)/320,points:[[cursor.x,cursor.y]]}};render();strokeInfo.textContent='已落笔，按方向键连线，空格抬笔。';
        if(event.key===' ')return;
      }
      finish({pointerId:-1,preventDefault(){}});strokeInfo.textContent='已经抬笔，可以移动光标。';
    }
  },listen);
  canvas.addEventListener('blur',()=>{if(drawingByKey)finish({pointerId:-1,preventDefault(){}});},listen);
  canvas.addEventListener('keydown',event=>{if(!(event.ctrlKey||event.metaKey)||!['z','Z','y','Y'].includes(event.key))return;event.preventDefault();if(saving)return;endCapture();if(event.key.toLowerCase()==='y'||event.shiftKey)history.redo();else history.undo();render();},listen);
  render();if(!ctx)say('这个浏览器暂时不能打开画纸，换色和贴纸仍可使用。');
  return {get dirty(){return !!active||isDirty();},get targetId(){return target;},save:saveDraft,
    setTarget(id,name,drawing){
      if(disposed)return false;
      if(id!==target&&(saving||active||isDirty())){say(saving?'小作品正在保存，请稍等一下～':'先保存手绘，或点“放弃未保存手绘”，再换另一件家具吧～');return false;}
      if(id===target&&(saving||active||isDirty()))return true;
      const changedTarget=id!==target,next=validateFurnitureDrawing(drawing)||{version:1,strokes:[]},nextBaseline=JSON.stringify(next);target=id||'';targetName=name||'家具';
      if(changedTarget||nextBaseline!==baseline){history=createDrawingHistory(next);baseline=nextBaseline;}
      if(ctx)say(target?`正在为「${targetName}」创作，画好后记得保存～`:'先选一件家具吧～');render();return true;
    },
    dispose(){if(disposed)return;disposed=true;events.abort();endCapture();try{onDirtyChange?.(false);}catch{}lastDirty=false;section.remove();},
  };
}
