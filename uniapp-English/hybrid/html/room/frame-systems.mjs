// Respect 90/120 Hz refresh without trying to catch up after a long pause.
export function frameTime(now,previous,lastRender,effectiveFPS){
  const interval=previous?now-previous:0, step=1000/effectiveFPS;
  if(lastRender&&now-lastRender<step-.5)return null;
  return {interval,dt:Math.min(interval/1000,.08),
    lastRender:lastRender&&now-lastRender<step*2?lastRender+step:now};
}

export function waterAnimation(actor,waterFx,wetDisc,furniture,now) {
      if(actor?.state==='watering'&&actor.waterTarget){
        const wroot=furniture.get(actor.waterTarget.id);
        if(wroot){waterFx.visible=true;waterFx.position.copy(wroot.position);waterFx.position.y+=.40;}
        const cycle=(now%900)/900;
        wetDisc.visible=true;wetDisc.scale.setScalar(1+Math.sin(now/160)*.04);wetDisc.rotation.z=now/900;
        waterFx.children.forEach((child,i)=>{
          if(child===wetDisc)return;
          const off=((i*113)%900)/900,t=(cycle+off)%1;child.visible=true;
          child.position.set(Math.sin(i*2.1)*.055,.40*(1-t)+.02,Math.cos(i*2.1)*.055*(1-t));
          child.scale.setScalar(.55+.45*(1-t));
        });
      } else if(waterFx.visible)waterFx.visible=false;
}
