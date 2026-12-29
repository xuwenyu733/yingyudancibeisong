import * as THREE from './vendor/three/three.module.js';
import { RoundedBoxGeometry } from './vendor/addons/geometries/RoundedBoxGeometry.js';
import { HOME_LIGHT } from './visual-style.mjs';

const backgrounds = { 'home-lounge':'#fff0d6', 'home-bedroom':'#ede3f5', 'home-closet':'#ffe3df', 'home-study':'#d9efec', 'home-market':'#f3eac6', 'home-visit':'#efdff2', 'home-weather':'#d7edfa', 'home-party':'#ffe2ee', garden: '#dce8c4', kitchen: '#f1e4cf', lab: '#dfe9ee', balcony: '#e8e1f2' };
const palettes = { 'home-lounge':'#d8a16c', 'home-bedroom':'#9b99cb', 'home-closet':'#cb877e', 'home-study':'#659f95', 'home-market':'#b69d56', 'home-visit':'#aa86b2', 'home-weather':'#76a6cc', 'home-party':'#d68d9f', garden: '#9ab57e', kitchen: '#c5936a', lab: '#aabed3', balcony: '#b1a1cf' };

/** Draw on demand. Its pointer targets and the lightweight button choices share the same IDs. */
export function createRoomLessonScene({ canvas, onPick, onFallback }) {
  const win = canvas.ownerDocument.defaultView;
  const abort = new win.AbortController();
  const listener = { signal: abort.signal };
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-4, 4, 2.8, -2.8, 0.1, 35);
  camera.position.set(0, 5.1, 8.4);
  camera.lookAt(0, 0.35, 0);
  scene.add(new THREE.HemisphereLight(HOME_LIGHT.sky, HOME_LIGHT.ground, 2));
  const sun = new THREE.DirectionalLight(HOME_LIGHT.key, 2.5);
  sun.position.set(-4, 8, 5);
  scene.add(sun);
  const props = new THREE.Group();
  scene.add(props);
  const materials = new Map();
  const targets = new Map();
  const ray = new THREE.Raycaster();
  const point = new THREE.Vector2();
  let renderer = null, observer = null, contextLost = false, disposed = false, touch = null;

  function mat(color) {
    if (!materials.has(color)) materials.set(color, new THREE.MeshStandardMaterial({ color, roughness: 0.78 }));
    return materials.get(color);
  }
  function add(geometry, color, x, y, z, parent = props) {
    const mesh = new THREE.Mesh(geometry, mat(color));
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }
  const box = (w, h, d, color, x, y, z, parent) =>
    add(new RoundedBoxGeometry(w, h, d, 1, Math.min(w, h, d, 0.1) * 0.32), color, x, y, z, parent);
  const ball = (r, color, x, y, z, parent) => add(new THREE.SphereGeometry(r, 12, 8), color, x, y, z, parent);
  const cylinder = (top, base, height, color, x, y, z, parent) =>
    add(new THREE.CylinderGeometry(top, base, height, 16), color, x, y, z, parent);
  const torus = (r, t, color, x, y, z, parent) =>
    add(new THREE.TorusGeometry(r, t, 6, 18), color, x, y, z, parent);

  function berry(x, y, z, group) {
    const flesh = ball(0.19, '#cb4867', x, y, z, group);
    flesh.scale.set(0.85, 1.1, 0.85);
    for (const side of [-1, 1]) {
      ball(0.073, '#637e50', x + side * 0.08, y + 0.18, z, group).scale.set(1.5, 0.42, 1);
      for (const offset of [-0.06, 0.04]) ball(0.011, '#fff1bd', x + side * 0.075, y + offset, z + 0.143, group);
    }
  }

  function flowerPot(kind, color, group) {
    if (kind === 'plant') box(1.15, 0.28, 0.9, '#bd8760', 0, 0.16, 0, group);
    else cylinder(0.52, 0.38, 0.4, color, 0, 0.21, 0, group);
    const soil = kind === 'dry' ? '#b48960' : kind === 'wet' ? '#554237' : '#846044';
    const showPlant = ['plant', 'wet', 'dry', 'short', 'tall'].includes(kind) || ['#c67679', '#77a68b', '#5e8fc2'].includes(color);
    if (!showPlant && kind === 'pot') return;
    cylinder(0.45, 0.45, 0.045, soil, 0, 0.42, 0, group);
    if (kind === 'dry') for (const x of [-0.28, 0.02, 0.25]) {
      box(0.018, 0.012, 0.26, '#704f39', x, 0.452, 0.03, group).rotation.y = x * 3;
    }
    if (kind === 'wet') for (const x of [-0.27, 0.03, 0.25]) ball(0.036, '#a3cede', x, 0.48, 0.3, group);
    const scale = kind === 'tall' ? 1.35 : kind === 'short' ? 0.68 : 0.91;
    box(0.045, 0.74 * scale, 0.045, '#508052', 0, 0.4 + 0.37 * scale, 0, group);
    for (const [x, y, angle] of [[-0.2, 0.49, 0.65], [0.2, 0.61, -0.55], [0, 0.81, 0.18]]) {
      const leaf = ball(0.195 * scale, x >= 0 ? '#64995b' : '#7ab46d', x * scale, 0.39 + y * scale, 0, group);
      leaf.scale.set(0.87, 0.43, 0.69);
      leaf.rotation.z = angle;
    }
  }

  function propFor(choice, group) {
    const { kind, color, id } = choice;
    const cream = '#fff2d6', wood = '#905737', red = '#d44542';
    if (kind === 'sofa') {
      box(1.35, .28, .78, color, 0, .23, 0, group);
      box(1.28, .6, .21, color, 0, .56, -.34, group).rotation.x = -.13;
      for (const side of [-1, 1]) {
        box(.2, .45, .81, color, side*.6, .39, 0, group);
        box(.48, .13, .65, '#ffcb6f', side*.25, .37, .06, group);
        box(.11, .17, .1, wood, side*.48, .08, .26, group);
      }
    } else if (kind === 'lamp') {
      cylinder(.25, .32, .11, wood, 0, .06, 0, group);
      cylinder(.045, .045, .7, wood, 0, .42, 0, group);
      ball(.14, cream, 0, .66, 0, group);
      cylinder(.25, .48, .5, color, 0, .92, 0, group);
      torus(.475, .024, cream, 0, .68, 0, group).rotation.x = Math.PI/2;
    } else if (kind === 'book') {
      box(1.05, .19, .82, cream, 0, .15, 0, group);
      for (const y of [.04,.26]) box(1.1, .055, .88, color, 0, y, 0, group);
      box(.12, .27, .88, color, -.51, .15, 0, group);
      box(.52, .02, .22, cream, .05, .29, -.09, group);
      group.rotation.y = -.35;
    } else if (kind === 'bed') {
      box(1.42, .21, .88, wood, 0, .18, 0, group);
      box(.13, .73, .92, wood, -.68, .38, 0, group);
      box(1.32, .16, .84, cream, 0, .35, 0, group);
      box(.86, .2, .9, color, .24, .4, 0, group);
      box(.1, .21, .91, '#e0ddfa', -.12, .41, 0, group);
      ball(.32, '#fffdf7', -.41, .48, 0, group).scale.set(.6,.42,1.09);
    } else if (kind === 'pillow') {
      ball(.56, color, 0, .27, 0, group).scale.set(1.09, .51, .73);
      for (const x of [-.46,.46]) for (const z of [-.27,.27])
        ball(.15, color, x, .27, z, group).scale.set(1,.62,1);
      torus(.5, .019, cream, 0, .27, 0, group).scale.set(1.2,.83,1);
      group.children.at(-1).rotation.x = Math.PI/2;
    } else if (kind === 'shoes') {
      for (const x of [-.26,.26]) {
        box(.4,.13,.86,cream,x,.08,0,group);
        box(.39,.22,.85,color,x,.22,0,group);
        box(.4,.32,.47,color,x,.35,-.18,group);
        cylinder(.14,.14,.035,wood,x,.51,-.18,group);
        for (const z of [.09,.2]) box(.29,.04,.04,cream,x,.34,z,group);
      }
      group.rotation.y = -.45;
    } else if (kind === 'hat') {
      cylinder(.66,.67,.07,color,0,.09,0,group);
      cylinder(.33,.4,.37,color,0,.29,0,group);
      cylinder(.39,.42,.1,red,0,.19,0,group);
    } else if (kind === 'apple') {
      for (const x of [-.13,.13]) ball(.37,color,x,.43,0,group).scale.set(1,1.09,1);
      cylinder(.026,.04,.3,wood,0,.88,0,group).rotation.z = -.17;
      const leaf = ball(.16,'#6c9e4b',.17,.96,0,group);
      leaf.scale.set(1.4,.43,.67); leaf.rotation.z = .41;
    } else if (kind === 'umbrella') {
      cylinder(.036,.036,1,wood,0,.72,0,group);
      torus(.12,.033,wood,-.12,.17,0,group);
      add(new THREE.SphereGeometry(.67,16,8,0,Math.PI*2,0,Math.PI/2),color,0,1,0,group).scale.y=.68;
      ball(.06,cream,0,1.47,0,group);
      for (let i=0;i<8;i++) ball(.045,cream,.67*Math.cos(i*Math.PI/4),1,.67*Math.sin(i*Math.PI/4),group);
    } else if (kind === 'plain-box' || kind==='star-box') {
      box(.92,.72,.87,color,0,.38,0,group);
      box(1,.16,.93,color,0,.8,0,group);
      if(kind==='star-box'){
        const star=new THREE.Shape();
        for(let i=0;i<10;i++){
          const a=Math.PI/2+i*Math.PI/5,r=i%2?.1:.22;
          if(i)star.lineTo(r*Math.cos(a),r*Math.sin(a));else star.moveTo(0,r);
        }
        add(new THREE.ShapeGeometry(star),'#ffdf88',0,.4,.45,group);
      }
    } else if (kind === 'gift') {
      box(.92,.72,.87,color,0,.38,0,group);
      box(1,.16,.93,color,0,.8,0,group);
      box(.14,.89,.95,cream,0,.45,0,group);
      box(1.01,.89,.12,cream,0,.45,0,group);
      for (const x of [-.14,.14]) torus(.14,.043,cream,x,1,0,group).rotation.z = x*3;
    } else if (kind === 'cake') {
      cylinder(.57,.57,.47,color,0,.25,0,group);
      for (const y of [.24,.49]) cylinder(.58,.58,.085,cream,0,y,0,group);
      for (let i=0;i<8;i++) ball(.078,red,.44*Math.cos(i*Math.PI/4),.58,.44*Math.sin(i*Math.PI/4),group);
      cylinder(.052,.052,.35,'#659bca',0,.7,0,group);
      ball(.08,'#f5aa29',0,.98,0,group).scale.y=1.45;
    } else if (['plant', 'pot', 'wet', 'dry', 'short', 'tall'].includes(kind)) flowerPot(kind, color, group);
    else if (kind === 'berries') {
      cylinder(0.55, 0.51, 0.11, '#f2d8a9', 0, 0.075, 0, group);
      const count = Number(id.at(-1));
      for (let i = 0; i < count; i++) berry((i - (count - 1) / 2) * 0.33, 0.285, i % 2 * 0.13, group);
    } else if (kind === 'can' || kind === 'jar') {
      cylinder(0.35, 0.31, 0.52, color, 0, 0.27, 0, group);
      if (kind === 'can') {
        torus(0.23, 0.045, '#52878f', 0.337, 0.37, 0, group);
        cylinder(0.075, 0.105, 0.47, color, -0.43, 0.48, 0, group).rotation.z = -0.72;
      } else cylinder(0.34, 0.34, 0.085, '#d7cbbb', 0, 0.57, 0, group);
    } else if (['bowl', 'plate', 'basket'].includes(kind)) {
      const tall = kind !== 'plate';
      cylinder(0.55, tall ? 0.32 : 0.48, tall ? 0.24 : 0.09, color, 0, tall ? 0.16 : 0.052, 0, group);
      cylinder(0.48, 0.48, 0.022, kind === 'basket' ? '#b18657' : '#f8ead4', 0, tall ? 0.285 : 0.103, 0, group);
      torus(0.49, tall ? 0.055 : 0.024, color, 0, tall ? 0.29 : 0.125, 0, group).rotation.x = Math.PI / 2;
      if (kind === 'basket') torus(0.43, 0.045, '#ab7851', 0, 0.34, 0, group);
    } else if (kind === 'notebook' || kind === 'ruler') {
      const writing = kind === 'notebook';
      box(0.97, writing ? 0.09 : 0.035, writing ? 0.77 : 0.29, color, 0, 0.07, 0, group);
      for (let i = 0; i < 6; i++) box(0.018, 0.013, writing ? 0.15 : (i % 2 ? 0.13 : 0.19), '#5d665e',
        i * 0.13 - 0.33, 0.119, writing ? -0.32 : -0.04, group);
    } else if (kind === 'shelf') {
      for (const side of [-1, 1]) box(0.1, 0.68, 0.72, color, side * 0.48, 0.36, 0, group);
      for (const level of [0.14, 0.42, 0.69]) box(1.02, 0.08, 0.72, color, 0, level, 0, group);
    } else if (kind === 'mat') {
      box(1.16, 0.07, 0.78, color, 0, 0.061, 0, group);
      cylinder(0.26, 0.26, 0.015, '#ffe3d4', 0, 0.109, 0.05, group);
      for (const [x, z] of [[-0.19, -0.14], [0, -0.24], [0.19, -0.14]]) {
        cylinder(0.085, 0.085, 0.016, '#ffe3d4', x, 0.109, z, group);
      }
    } else for (const [x, y, z] of [[0, 0.13, 0.2], [-0.31, 0.1, -0.17], [0.26, 0.14, -0.2]]) ball(0.2, color, x, y, z, group);
  }

  let sizedWidth=0,sizedHeight=0,modelKey='',confirmed='';
  function draw() {
    if (!renderer || contextLost || disposed) return;
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    if(width!==sizedWidth||height!==sizedHeight){
      renderer.setSize(width, height, false);
      sizedWidth=width;sizedHeight=height;
    }
    const ratio = width / height;
    const halfHeight = Math.max(2.2, 3.8 / ratio);
    camera.left = -halfHeight * ratio;
    camera.right = halfHeight * ratio;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }

  function reset() {
    props.traverse((node) => node.geometry?.dispose());
    for (const material of materials.values()) material.dispose();
    materials.clear();
    props.clear();
    targets.clear();
  }

  function setChoices(choices, theme, stageKey='') {
    if (!renderer || disposed) return;
    const nextKey=JSON.stringify([theme,stageKey,choices.map(x=>x.id)]);
    if(modelKey===nextKey)return;
    reset();
    modelKey=nextKey;confirmed='';
    scene.background = new THREE.Color(backgrounds[theme] || backgrounds.garden);
    box(7.32, 0.25, 3.1, palettes[theme] || palettes.garden, 0, -0.27, 0);
    box(7.12, 0.13, 2.94, '#fcf0d5', 0, -0.08, 0);
    if (theme === 'balcony') {
      for (let i = 0; i < 11; i++) box(0.08, 0.95, 0.08, '#fcf4eb', (i - 5) * 0.65, 0.56, -1.32);
      box(6.8, 0.14, 0.12, '#fcf4eb', 0, 1.02, -1.32);
    } else {
      box(7.0, 0.2, 0.09, theme === 'garden' ? '#9eaa7d' : '#d0ae96', 0, 0.21, -1.32);
      for (const x of [-3.25, 3.25]) box(0.085, 0.56, 0.085, '#d6b895', x, 0.26, -1.32);
    }
    for (const [index, choice] of choices.entries()) {
      const group = new THREE.Group();
      group.position.set((index - (choices.length - 1) / 2) * 2.26, 0, 0.22);
      props.add(group);
      propFor(choice, group);
      box(1.83, 0.068, 1.64, '#e0cfb4', 0, -0.02, 0, group);
      targets.set(choice.id, group);
    }
    draw();
  }

  function confirm(choiceId, stepId) {
    const group = targets.get(choiceId);
    if (!group || disposed || confirmed===choiceId) return;
    confirmed=choiceId;
    const marker = torus(0.79, 0.029, '#739c69', 0, 0.065, 0, group);
    marker.rotation.x = Math.PI / 2;
    if (stepId === 'water' || stepId === 'dry' || stepId === 'transfer-water') {
      for (let i = 0; i < 3; i++) ball(0.056, '#91c4d9', (i - 1) * 0.2, 0.61 + i * 0.09, 0.43, group).scale.y = 1.4;
    } else if (stepId === 'put' || stepId === 'transfer-put' || stepId === 'share') {
      for (const x of [-0.16, 0.16]) berry(x, choiceId === 'plate' || choiceId === 'pet-place' ? 0.32 : 0.47, 0.25, group);
    }
    draw();
  }

  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(win.devicePixelRatio || 1, 1.35));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  } catch { return null; }
  if (win.ResizeObserver) {
    observer = new win.ResizeObserver(draw);
    observer.observe(canvas);
  } else win.addEventListener('resize', draw, listener);

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    contextLost = true;
    onFallback();
  }, listener);
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    draw();
  }, listener);
  canvas.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary) { touch = null; return; }
    if (event.button !== 0) return;
    touch = { id: event.pointerId, x: event.clientX, y: event.clientY };
  }, listener);
  canvas.addEventListener('pointermove', (event) => {
    if (touch?.id === event.pointerId && Math.hypot(event.clientX - touch.x, event.clientY - touch.y) > 16) touch = null;
  }, listener);
  canvas.addEventListener('pointerleave', (event) => { if (touch?.id === event.pointerId) touch = null; }, listener);
  canvas.addEventListener('pointercancel', () => { touch = null; }, listener);
  canvas.addEventListener('pointerup', (event) => {
    const start = touch;
    touch = null;
    if (contextLost || !event.isPrimary || event.button !== 0 || !start || start.id !== event.pointerId ||
        Math.hypot(event.clientX - start.x, event.clientY - start.y) > 16) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    point.set((event.clientX - rect.left) * 2 / rect.width - 1, 1 - (event.clientY - rect.top) * 2 / rect.height);
    ray.setFromCamera(point, camera);
    for (const [id, group] of targets) {
      if (ray.intersectObject(group, true).length) {
        onPick(id);
        break;
      }
    }
  }, listener);

  return {
    setChoices, confirm, draw,
    dispose() {
      if (disposed) return;
      disposed = true;
      abort.abort();
      observer?.disconnect();
      reset();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
