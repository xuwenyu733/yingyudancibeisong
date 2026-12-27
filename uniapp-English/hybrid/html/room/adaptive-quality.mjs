/** Sample only active frames. Slow rendering lowers resolution; sustained headroom restores it. */
export function applySceneQuality({renderer,light,scene,next}){
 const shadowChanged=renderer.shadowMap.enabled!==next.shadows;
 renderer.shadowMap.enabled=next.shadows;light.shadow.mapSize.set(next.shadowSize,next.shadowSize);light.shadow.map?.dispose();light.shadow.map=null;
 // Toon programs compiled with shadows must be rebuilt when the feature changes.
 // Otherwise some drivers keep the old shadow sampler after its target is freed.
 if(shadowChanged)scene.traverse(node=>{for(const material of Array.isArray(node.material)?node.material:node.material?[node.material]:[])material.needsUpdate=true;});
}
export function createAdaptiveQuality({enabled=true,pixelRatio=1.5,devicePixelRatio=pixelRatio,shadowSize=1024,maxFPS=60,onChange=()=>{}}={}){
 let level=0,slow=0,fast=0,lastChange=-Infinity,started=null;
 // On a 1x display a drop from a 1.5x cap to 1.17x changes no pixels.
 const nativeRatio=Math.min(pixelRatio,devicePixelRatio||pixelRatio);
 const settings=()=>({
  level,
  maxPixelRatio:level===0?pixelRatio:Math.min(pixelRatio,Math.max(.72,nativeRatio*(level===1?.82:.58))),
  shadowSize:Math.min(shadowSize,[shadowSize,512,256][level]),shadows:level<2,
 });
 // Measure work in short windows. A single good frame should not erase
 // sustained stutter; a single missed refresh should not lower quality.
 const budget=1000/maxFPS;
 let elapsed=0,work=0,frames=0,stalled=false;
 function reset(){slow=fast=elapsed=work=frames=0;started=null;stalled=false;}
 function sample({now,interval,cost=0,active=true}){
  // Browsers also throttle visible-but-occluded windows to one tick per
  // second. Treat the long gap as a pause unless the renderer itself was
  // busy for a substantial part of it.
  const throttled=interval>=1000&&(!Number.isFinite(cost)||cost<interval/4);
  if(!enabled||!active||!Number.isFinite(now)||!Number.isFinite(interval)||interval<=0||throttled){
   reset();return;
  }
  // Ignore a single suspended frame, but do not continually reset when a
  // genuinely overloaded foreground device cannot render even four fps.
  if(interval>250&&!stalled){reset();stalled=true;started=now;return;}
  stalled=interval>250;
  if(started===null)started=now;
  if(now-started<2000)return;
  elapsed+=Math.min(interval,stalled?500:100);
  work+=Math.min(Math.max(cost,0),100);
  frames++;
  if(elapsed<1000)return;
  const average=elapsed/frames,averageCost=work/frames;
  const over=average>budget*1.12||averageCost>budget*.85;
  const under=average<budget*1.07&&averageCost<budget*.55;
  slow=over?slow+elapsed:0;
  fast=under?fast+elapsed:0;
  elapsed=work=frames=0;
  if(now-lastChange<10000)return;
  const next=slow>=3000?Math.min(2,level+1):fast>=15000?Math.max(0,level-1):level;
  if(next!==level){level=next;slow=fast=0;lastChange=now;onChange(settings());}
 }
 return {sample,getState:settings,reset};
}

/**
 * Reuse the furniture shadow pass in automatic low-power mode. The pet and
 * ball have independent moving contact shadows. Never bake a live character
 * into a static texture, even on the first frame following a layout change.
 */
export function createFurnitureShadowCache(scene, sun, furniture) {
 const items=new Map();
 let lastShadowMap=null;
 function changed() {
  let count=0;
  for(const [id,root] of furniture) {
   if(id==='pet')continue;
   count++;
   const old=items.get(root);
   if(!old||old.visible!==root.visible||old.parent!==root.parent||
      !old.position.equals(root.position)||!old.rotation.equals(root.quaternion)||
      !old.scale.equals(root.scale))return true;
  }
  return count!==items.size;
 }
 function remember() {
  items.clear();
  for(const [id,root] of furniture) {
   if(id!=='pet')items.set(root,{parent:root.parent,visible:root.visible,
    position:root.position.clone(),rotation:root.quaternion.clone(),scale:root.scale.clone()});
  }
 }
 return function draw(renderer,camera,cache) {
  const shadow=sun.shadow;
  if(!cache||!renderer.shadowMap.enabled){
   lastShadowMap=null;
   items.clear();
   shadow.autoUpdate=true;
   renderer.render(scene,camera);
   return;
  }
  shadow.autoUpdate=false;
  // Three replaces shadowMap during WebGL context recovery and releases
  // the light's target when a quality level changes.
  if(lastShadowMap===renderer.shadowMap&&shadow.map&&!shadow.needsUpdate&&!changed()){
   renderer.render(scene,camera);
   return;
  }
  const muted=[];
  for(const root of scene.children){
   if(root!==furniture.get('pet')&&furniture.get(root.name)===root)continue;
   if(root.isLight)continue;
   root.traverse(node=>{if(node.castShadow){muted.push(node);node.castShadow=false;}});
  }
  try{
   shadow.needsUpdate=true;
   renderer.render(scene,camera);
   lastShadowMap=renderer.shadowMap;
   remember();
  }finally{
   for(const node of muted)node.castShadow=true;
  }
 };
}
