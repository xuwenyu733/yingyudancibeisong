import * as THREE from './vendor/three/three.module.js';
import {ROOM} from './layout.js';
import {MovementController} from './movement.mjs';
import {createPath} from './navigation.mjs';
import {SEATS,fitSeat,resolveSeatApproach,WATER_TARGETS,fitWater,resolveWaterApproach,waterFacing} from './seats.mjs';
import {PET_BODY_RADIUS,insidePetBounds} from './pet-boundary.mjs';

export function pointBlocked(obstacles,x,z) { return obstacles.some(o=>x>=o.minX&&x<=o.maxX&&z>=o.minZ&&z<=o.maxZ); }

// Read live obstacles, seat anchors and motion preferences on every interaction.
// A new layout can replace them while the animal is still mounted.
export function createPetActorClass(world) {
const {scene,furniture,bounds,doc,notify,updateStatus,resolveSeat}=world;
const insideObstacle=(x,z)=>pointBlocked(world.obstacles,x,z);
function clearSegment(a,b) {
  // 连续线段测试：低帧率时也不会跨过薄家具。碰撞盒已含宠物半径。
  for(const o of world.obstacles) {
    let lo=0,hi=1;
    for(const axis of ['x','z']) {
      const d=b[axis]-a[axis],min=o[axis==='x'?'minX':'minZ'],max=o[axis==='x'?'maxX':'maxZ'];
      if(Math.abs(d)<1e-9) { if(a[axis]<min||a[axis]>max) {lo=2;break;} }
      else {let t1=(min-a[axis])/d,t2=(max-a[axis])/d; if(t1>t2)[t1,t2]=[t2,t1];lo=Math.max(lo,t1);hi=Math.min(hi,t2);}
    }
    if(lo<=hi&&hi>=0&&lo<=1) return false;
  }
  return true;
}
const smooth=t=>t*t*(3-2*t);
function angleLerp(a,b,t) { return a+Math.atan2(Math.sin(b-a),Math.cos(b-a))*t; }
class PetActor {
  constructor(character) {
    const model=character.model;this.character=character;
    this.root=new THREE.Group(); this.root.name='pet'; scene.add(this.root); furniture.set('pet',this.root);
    this.gait=new THREE.Group(); this.root.add(this.gait);
    const facing=new THREE.Group(); facing.scale.setScalar(ROOM.petHeight); this.gait.add(facing); facing.add(model);
    this.facing=facing; // 浇水鞠躬等姿态直接旋转朝向组
    this.pose=character.pose;
    this.ctrl=new MovementController({speed:1.15,acceleration:3.8,braking:6,turnRate:6.8,bounds});
    this.ctrl.x=.65; this.ctrl.z=2.83; this.ctrl.yaw=this.ctrl.renderYaw=.15;
    this.root.position.set(this.ctrl.x,.09,this.ctrl.z); this.root.rotation.y=.15;
    this.state='idle'; this.desiredSeated=false; this.path=[]; this.pendingPoint=null;
    this.seatId=null;this.pendingSeatId=null;this.seatWorld=new THREE.Vector3();this.approachWorld=new THREE.Vector3();this.seatYaw=0;
    this.waterTarget=null;this.pendingWater=false;this.waterT=0;this.waterDuration=1.7;
    this.elapsed=0; this.phase=0; this.gaitWeight=0; this.transition=null;
    // 接触阴影只跟宠物走，不会在动画中锁在原地。
    const texCanvas=doc.createElement('canvas');texCanvas.width=texCanvas.height=64;
    const ctx=texCanvas.getContext('2d'),g=ctx.createRadialGradient(32,32,1,32,32,32);
    g.addColorStop(0,'rgba(103,74,43,.24)');g.addColorStop(1,'rgba(103,74,43,0)');ctx.fillStyle=g;ctx.fillRect(0,0,64,64);
    this.shadow=new THREE.Mesh(new THREE.PlaneGeometry(1.25,1.03),new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(texCanvas),transparent:true,depthWrite:false}));
    this.shadow.rotation.x=-Math.PI/2; scene.add(this.shadow);
  }
  setState(state) { this.state=state;this.elapsed=0;notify('pet-state',{state}); }
  routeTo(point,state='walking') {
    const route=createPath({x:this.ctrl.x,z:this.ctrl.z},{x:point.x,z:point.z},{bounds,obstacles:world.obstacles,cellSize:.18});
    if(!route) {notify('path-blocked');return false;}
    // A finger can update the goal several times during one stride. Preserve
    // locomotion between walk targets, but stop before a seat/pose transition.
    const retarget=route.length>0&&state==='walking'&&this.state==='walking'&&!!this.ctrl.target;
    this.path=route;
    if(!retarget){this.ctrl.stop();this.setState(state);}
    this.nextWaypoint();
    return true;
  }
  nextWaypoint() {
    const p=this.path.shift(); if(p)this.ctrl.setTarget(p.x,p.z);
  }
  toggleSeat(seatId='sofa',{guided=true}={}) {
    if(!SEATS[seatId])return;
    this.pendingWater=false;this.waterTarget=null;this.guideSeat=guided?seatId:null;
    const already=this.seatId===seatId&&this.desiredSeated;
    this.pendingPoint=null;
    if(already) {
      this.desiredSeated=false;this.pendingSeatId=null;
      if(['seated','sitting-down'].includes(this.state))this.standUp();
      else if(this.state==='approaching'){this.ctrl.stop();this.path=[];this.seatId=null;this.setState('idle');}
      updateStatus();return;
    }
    this.desiredSeated=true;this.pendingSeatId=seatId;
    if(['idle','walking'].includes(this.state))this.goToSeat(seatId);
    else if(['seated','sitting-down'].includes(this.state))this.standUp();
    else if(this.state==='approaching'){this.ctrl.stop();this.path=[];this.goToSeat(seatId);}
    else if(this.state==='watering'){this.pendingWater=false;this.facing.rotation.x=0;this.root.position.y=.09;this.pose.setWatering?.(0);this.setState('idle');this.goToSeat(seatId);}
    updateStatus();
  }
  /** 点击花盆：无论坐在沙发还是软凳上都会先起立，走过去然后再弯腰浇水。 */
  requestWater(targetId='floor-pot') {
    if(this.state==='watering'&&this.waterTarget?.id===targetId)return false;
    const root=furniture.get(targetId);if(!root||!WATER_TARGETS[targetId])return false;
    const fitted=fitWater(root,targetId);if(!fitted)return false;
    const approach=resolveWaterApproach(root,targetId,{obstacles:world.obstacles,bounds,from:{x:this.ctrl.x,z:this.ctrl.z},petRadius:PET_BODY_RADIUS});
    if(!approach){notify('water-blocked',{targetId});return false;}
    this.waterTarget={id:targetId,fitted:{approachWorld:approach,facingYaw:waterFacing(root,approach)}};
    this.pendingPoint=null;this.pendingSeatId=null;this.pendingWater=true;this.desiredSeated=false;
    let started=true;
    if(['idle','walking'].includes(this.state))started=this.goToWater();
    else if(['seated','sitting-down'].includes(this.state))this.standUp();
    else if(this.state==='approaching'){this.ctrl.stop();this.path=[];this.seatId=null;started=this.goToWater();}
    else if(this.state==='hopping-on'||this.state==='hopping-off'){/* 落地后由 hop 分支接管继续去浇水 */started=true;}
    else if(this.state==='watering'){this.facing.rotation.x=0;this.root.position.y=.09;this.pose.setWatering?.(0);this.setState('idle');started=this.goToWater();}
    else started=true;
    if(!started){this.pendingWater=false;this.waterTarget=null;}
    if(started)updateStatus();
    return started;
  }
  /** pendingWater 只在这里被消费：一路保留到到达浇水点，由 startWatering 清零。 */
  goToWater() {
    if(!this.waterTarget)return false;
    const started=this.routeTo(this.waterTarget.fitted.approachWorld);if(!started){this.pendingWater=false;this.waterTarget=null;}return started;
  }
  startWatering() {
    this.pendingWater=false;
    const yaw=this.waterTarget?.fitted.facingYaw??this.ctrl.renderYaw;
    this.ctrl.yaw=this.ctrl.renderYaw=yaw;this.root.rotation.y=yaw;
    this.waterT=0;this.setState('watering');notify('water-start',{targetId:this.waterTarget?.id||null});
  }
  goToSeat(seatId) {
    this.pendingSeatId=null;
    if(!this.useSeat(seatId)){this.desiredSeated=false;this.seatId=null;return;}
    // Keep the original standing point so the editor can clear the space
    // immediately in front of the seat. Revalidate it against the live layout.
    this.seatOrigin={x:this.ctrl.x,z:this.ctrl.z};
    if(this.routeTo(this.approachWorld,'approaching'))return;
    this.desiredSeated=false;this.pendingSeatId=null;this.seatId=null;
  }
  planSeat(seatId,from=this.ctrl) {
    const root=furniture.get(seatId);
    const fitted=root&&fitSeat(root,seatId);
    if(!fitted)return null;
    if(seatId==='sofa'){resolveSeat();fitted.seatWorld=world.seatWorld;}
    if(!insidePetBounds(fitted.seatWorld,bounds))return {message:'这里太靠近房间边缘啦，先把座椅往屋里挪一点吧～'};
    const approach=resolveSeatApproach(root,seatId,{obstacles:world.obstacles,bounds,from:{x:from.x,z:from.z},petRadius:PET_BODY_RADIUS});
    if(!approach)return {message:'座椅边的通道太窄啦，先调整家具留出屋内通道吧～'};
    return {fitted,approach};
  }
  useSeat(seatId) {
    const plan=this.planSeat(seatId);
    if(!plan)return false;
    if(plan.message){notify('seat-blocked',{id:seatId,message:plan.message});return false;}
    const {fitted,approach}=plan;
    this.seatId=seatId;
    this.seatWorld.copy(fitted.seatWorld);this.approachWorld.copy(approach);this.seatYaw=fitted.seatYaw;
    return true;
  }
  walkTo(point) {
    if(!insidePetBounds(point,bounds)||insideObstacle(point.x,point.z))return false;
    this.pendingWater=false;this.waterTarget=null;
    this.desiredSeated=false;this.pendingSeatId=null;
    if(!['idle','walking','approaching'].includes(this.state)) {
      // 浇水时点地面：已经站直，直接中断浇水改走过去（不能只记 pendingPoint，idle 分支不会消费它）。
      if(this.state==='watering'){this.pendingWater=false;this.facing.rotation.x=0;this.root.position.y=.09;this.pose.setWatering?.(0);this.setState('idle');return this.routeTo(point);}
      this.pendingPoint={x:point.x,z:point.z}; if(['seated','sitting-down'].includes(this.state))this.standUp(); return true;
    }
    this.pendingPoint=null;this.seatId=null;return this.routeTo(point);
  }
  hop(on) {
    this.ctrl.stop(); this.path=[];
    const target=on?this.seatWorld.clone():this.approachWorld.clone();
    // 起跳/落座时有独立高度轨道，坐姿权重随后再压低臀部，始终接触坐垫。
    target.y=on?this.seatWorld.y+.008:.09;
    const seatYaw=this.seatYaw;
    this.transition={from:this.root.position.clone(),to:target,fromYaw:this.root.rotation.y,toYaw:seatYaw,duration:on?.82:.70,on};
    this.setState(on?'hopping-on':'hopping-off');
  }
  sitDown() { this.pose.sit();this.setState('sitting-down'); }
  standUp() { this.pose.stand();this.setState('standing-up'); }
  finishSeatExit() {
    // Advance only the finite stand / hop sequence. Never skip walking,
    // route a queued destination or advance any other room activity.
    if(this.desiredSeated||this.pendingPoint||this.pendingSeatId||this.pendingWater)return false;
    const exiting=['hopping-on','standing-up','hopping-off'];
    const still={x:0,z:0};
    for(let i=0;i<48&&exiting.includes(this.state);i++)this.update(.08,still);
    return this.state==='idle';
  }
  update(dt,axis) {
    this.elapsed+=dt; this.pose.update(dt);
    const mobile=['idle','walking','approaching'].includes(this.state);
    const keyboard=Math.hypot(axis.x,axis.z)>.01;
    if(keyboard){
      // Movement is newer than a queued walk, seat or watering request, even
      // while the current hop must finish safely. Don't act on an old target.
      this.pendingWater=false;this.waterTarget=null;this.pendingPoint=null;
      this.pendingSeatId=null;this.desiredSeated=false;this.guideSeat=null;
    }
    if(mobile) {
      if(keyboard) {this.seatId=null;this.path=[];if(this.state!=='walking')this.setState('walking');}
      const before={x:this.ctrl.x,z:this.ctrl.z}; this.ctrl.update(dt,axis);
      if(!clearSegment(before,{x:this.ctrl.x,z:this.ctrl.z})) {
        this.ctrl.x=before.x;this.ctrl.z=before.z;this.ctrl.stop();this.path=[];
        this.pendingWater=false;this.waterTarget=null;
        if(this.state==='approaching'){this.desiredSeated=false;this.seatId=null;}
        if(this.state!=='idle')this.setState('idle');
      }
      this.root.position.set(this.ctrl.x,.09,this.ctrl.z);this.root.rotation.y=this.ctrl.renderYaw;
      if(!keyboard&&!this.ctrl.target&&this.ctrl.currentSpeed===0) {
        if(this.path.length)this.nextWaypoint();
        else if(this.state==='approaching') {if(this.desiredSeated)this.hop(true);else this.setState('idle');}
        else if(this.state==='walking'){if(this.pendingWater)this.startWatering();else this.setState('idle');}
      }
    } else if(this.state==='hopping-on'||this.state==='hopping-off') {
      const tr=this.transition,t=Math.min(1,this.elapsed/tr.duration),s=smooth(t);
      this.root.position.lerpVectors(tr.from,tr.to,s);
      this.root.position.y+=Math.sin(Math.PI*t)*.43;
      this.root.rotation.y=angleLerp(tr.fromYaw,tr.toYaw,s);
      if(t===1) {
        if(tr.on) {
          if(this.desiredSeated&&(!this.pendingSeatId||this.pendingSeatId===this.seatId)){
            this.pendingSeatId=null;this.sitDown();
          }else this.standUp();
        }
        else {
          this.ctrl.x=tr.to.x;this.ctrl.z=tr.to.z;this.ctrl.yaw=this.ctrl.renderYaw=tr.toYaw;
          this.seatId=null;this.setState('idle');
          if(this.pendingSeatId){const next=this.pendingSeatId;this.pendingSeatId=null;this.goToSeat(next);}
          else if(this.desiredSeated)this.goToSeat(this.seatId||'sofa');
          else if(this.pendingPoint){const p=this.pendingPoint;this.pendingPoint=null;this.walkTo(p);}
          else if(this.pendingWater)this.goToWater();
        }
      }
    } else if(this.state==='sitting-down'||this.state==='standing-up'||this.state==='seated') {
      // 无论坐在哪件家具上，一按移动键就自动起立；起立完成并落地后由 idle 分支接管行走。
      if(keyboard&&this.state!=='standing-up')this.standUp();
      this.root.position.copy(this.seatWorld);
      this.root.position.y+=.008-this.pose.contactY*ROOM.petHeight*this.pose.amount;
      if(this.state==='sitting-down'&&this.elapsed>=(this.pose.duration?.sit||.70)+.05) {this.setState('seated');if(!this.desiredSeated)this.standUp();else if(this.guideSeat===this.seatId){this.guideSeat=null;notify('studio-step',{step:'interact'});}}
      else if(this.state==='standing-up'&&this.elapsed>=(this.pose.duration?.stand||.55)+.05)this.hop(false);
    } else if(this.state==='watering') {
      // 站在盆栽前弯腰两次（面向盆栽），模拟浇水；一按移动键立刻取消并恢复行走。
      if(keyboard){this.facing.rotation.x=0;this.root.position.y=.09;this.pose.setWatering?.(0);this.setState('idle');}
      else {
        this.waterT+=dt;
        const total=this.waterDuration,t=Math.min(1,this.waterT/total);
        this.facing.rotation.x=-Math.sin(Math.PI*Math.min(1,this.waterT/(total*.55)))*.16;
        // 手臂随浇水节奏抬起/收回（端着水壶前伸），与整体前倾叠加。
        this.pose.setWatering?.(Math.sin(Math.PI*Math.min(1,this.waterT/(total*.9))));
        this.root.position.y=.09-Math.abs(Math.sin(t*Math.PI*3))*.05;
        if(t>=1){
          const targetId=this.waterTarget?.id||null;
          this.waterTarget=null;this.facing.rotation.x=0;this.root.position.y=.09;
          this.pose.setWatering?.(0);this.setState('idle');notify('water-done',{targetId});
        }
      }
    }
    // 按实际路程驱动起伏，停止时渐隐；脸的朝向始终来自实际位移方向。
    const weight=mobile?Math.min(1,this.ctrl.currentSpeed/this.ctrl.speed):0;
    this.gaitWeight=world.reducedMotion?0:THREE.MathUtils.damp(this.gaitWeight,weight,12,dt);
    this.phase+=this.ctrl.stepDistance/.48*Math.PI*2;
    this.pose.setLocomotion?.({speed:mobile&&!world.reducedMotion?this.ctrl.currentSpeed:0,phase:this.phase,weight:this.gaitWeight});
    this.shadow.position.set(this.root.position.x,(mobile||this.state==='watering')?.077:this.seatWorld.y+.012,this.root.position.z);
    this.shadow.visible=!['hopping-on','hopping-off'].includes(this.state);
    this.shadow.scale.setScalar(mobile?1:.85);
  }
}

return PetActor;
}
