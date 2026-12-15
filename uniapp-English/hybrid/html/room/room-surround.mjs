import * as THREE from './vendor/three/three.module.js';

// A single bounded, still illustration behind the room. Its middle is transparent:
// the room's normal light / background transition and saved colours stay in control.
function illustrate(paper, aspect, art, palette, night) {
  const portrait = aspect < 1;
  const w = portrait ? 448 : 480 * aspect;
  const h = portrait ? 448 / aspect : 480;
  const g = paper.getContext('2d');
  if (!g) return;
  // The GPU texture never changes size. Paint in logical viewport coordinates
  // so a phone rotation neither stretches the artwork nor redefines GL storage.
  g.setTransform(paper.width/w,0,0,paper.height/h,0,0);
  g.clearRect(0,0,w,h);
  const space = art.id === 'space', sea = art.id === 'ocean';
  const candy = palette === 'candy', quiet = palette === 'eye-care';
  const sky = night ? '#394975' : quiet ? '#abc1a8' : candy ? '#ecbddf' :
    art.id === 'original' ? '#a7dbd8' : space ? '#98a9e2' : sea ? '#80d2e1' : '#a7d9bc';
  const land = night ? '#4b5f81' : quiet ? '#738d76' : candy ? '#df9eb9' :
    space ? '#869acc' : sea ? '#49b4bd' : '#80b182';
  const mist = g.createLinearGradient(0,0,0,h);
  mist.addColorStop(0,sky+'c2');
  mist.addColorStop(.45,sky+'00');
  mist.addColorStop(.73,land+'00');
  mist.addColorStop(1,land+'47');
  g.fillStyle=mist;g.fillRect(0,0,w,h);
  if (quiet) return;
  const glow=g.createRadialGradient(w*.31,h*.34,0,w*.31,h*.34,w*.59);
  glow.addColorStop(0,night?'#ffe9c522':'#fffce6ba');
  glow.addColorStop(1,'#fff9dd00');g.fillStyle=glow;g.fillRect(0,0,w,h);
  function cloud(x,y,scale) {
    g.save();g.translate(x*w,y*h);g.scale(scale,scale);
    g.fillStyle=night?'#e2ebff19':'#ffffff6a';
    g.beginPath();g.moveTo(-88,8);
    g.bezierCurveTo(-86,-3,-76,-11,-56,-9);
    g.bezierCurveTo(-50,-43,-8,-43,2,-18);
    g.bezierCurveTo(18,-26,34,-17,35,-5);
    g.bezierCurveTo(56,-9,67,-2,75,8);g.fill();g.restore();
  }
  if(!space) {
    cloud(.025,portrait ? .235:.34,1.05);
    cloud(.96,portrait ? .18:.25,.88);
    cloud(.79,.082,.42);
  }
  // Low rolling banks, set well outside the house. No animation or particle loop.
  for(const [start,mid,end,opacity] of [[.72,1,.84,'32'],[.85,.94,.69,'3c'],[.88,1.03,.83,'36']]){
    g.fillStyle=land+opacity;g.beginPath();g.moveTo(0,h*start);
    g.bezierCurveTo(w*.3,h*(start+.025),w*.4,h*mid,w*.55,h*mid);
    g.bezierCurveTo(w*.71,h*mid,w*.79,h*(end-.03),w,h*end);
    g.lineTo(w,h);g.lineTo(0,h);g.fill();
  }
  const leaf=(x,y,size,rotation,color)=>{
    g.save();g.translate(x*w,y*h);g.rotate(rotation);g.scale(size,size);g.beginPath();
    g.moveTo(0,0);g.bezierCurveTo(-.58,-.35,-.22,-.89,0,-1);
    g.bezierCurveTo(.43,-.78,.37,-.21,0,0);g.fillStyle=color;g.fill();g.restore();
  };
  if(!space)for(const dir of [-1,1]){
    const at=x=>dir===1?1-x:x, y=dir===1?.79:.85;
    leaf(at(.042),y,44,-dir*.35,land+'94');
    leaf(at(.041),y,30,-dir*1.11,land+'79');
    leaf(at(.042),y,37,dir*.77,land+'b3');
    leaf(at(.008),y+.044,52,-dir*1.2,land+'6b');
    leaf(at(.113),y+.06,22,-dir*.9,land+'87');
  }
  for (const [u,v,r] of [[.075,.43,4],[.19,.185,5],[.64,.133,4],[.905,.3,6],[.957,.6,3],[.824,.768,4],[.136,.69,6],[.707,.831,5]]){
    g.save();g.translate(u*w,v*h);g.scale(r,r*1.24);
    g.fillStyle=night||space?'#fff3cdde':'#fffef3d8';g.beginPath();g.moveTo(0,-1);
    g.quadraticCurveTo(.13,-.1,1,0);g.quadraticCurveTo(.13,.1,0,1);
    g.quadraticCurveTo(-.13,.1,-1,0);g.quadraticCurveTo(-.13,-.1,0,-1);
    g.fill();g.restore();
  }
}

export function createRoomSurround(scene,doc) {
  const paper=doc.createElement('canvas'),shade=doc.createElement('canvas');
  paper.width=paper.height=640;
  shade.width=shade.height=128;
  const ctx=shade.getContext('2d');
  if(!ctx||!paper.getContext('2d'))return {resize(){},setTheme(){}};
  // Feather the wooden plinth with a prepainted contact shadow. No extra light,
  // shadow pass, hit target or change to the camera's fitting bounds.
  for(let inset=7;inset<=23;inset++){
    ctx.fillStyle='rgba(92,58,29,.027)';
    ctx.fillRect(inset,inset,128-2*inset,128-2*inset);
  }
  function plane(surface,name,order){
    const map=new THREE.CanvasTexture(surface);
    map.generateMipmaps=false;map.minFilter=THREE.LinearFilter;map.colorSpace=THREE.SRGBColorSpace;
    const material=new THREE.MeshBasicMaterial({map,transparent:true,depthWrite:false,toneMapped:false});
    const mesh=new THREE.Mesh(new THREE.PlaneGeometry(1,1),material);
    mesh.name=name;mesh.renderOrder=order;mesh.raycast=()=>{};scene.add(mesh);
    return mesh;
  }
  const sky=plane(paper,'room-surround',-1000);
  const shadow=plane(shade,'room-contact-shadow',-999);
  shadow.rotation.x=-Math.PI/2;shadow.position.set(.04,-.36,.13);
  sky.frustumCulled=false;sky.matrixAutoUpdate=false;
  // Follow both the game's orthographic lens and the postcard lens without
  // resizing a canvas or allocating a new texture on each frame.
  const placement=new THREE.Matrix4();
  sky.onBeforeRender=(_renderer,_scene,lens)=>{
    placement.makeScale((lens.right-lens.left)/lens.zoom,(lens.top-lens.bottom)/lens.zoom,1);
    placement.setPosition((lens.right+lens.left)/2,(lens.top+lens.bottom)/2,1-lens.far);
    sky.matrixWorld.multiplyMatrices(lens.matrixWorld,placement);
  };
  let ratio=1,art=null,palette='',night=false,painted='';
  function paint(){
    if(!art)return;
    const key=[ratio,art.id,palette,night].join(':');
    if(key===painted)return;
    illustrate(paper,ratio,art,palette,night);
    sky.material.map.needsUpdate=true;painted=key;
  }
  return {
    resize(w,h,tier){
      ratio=Math.max(.3,Math.min(4,Math.round(w/h*20)/20));shadow.scale.set(tier.width*1.32,tier.depth*1.32,1);paint();
    },
    setTheme(theme,ui,dark){
      art=theme;palette=ui;night=dark;paint();
    }
  };
}
