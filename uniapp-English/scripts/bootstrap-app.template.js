import {startProtectedHouse} from './protected-entry.js';
import {notifyHost} from './host-credits.mjs';

let roomExitDispatched = false;
let roomExitQueued = false;
function notifyAppHost(event, detail) {
  if (event !== 'room-access-exit' || !window.plus) {
    notifyHost(event, detail);
    return;
  }
  if (roomExitDispatched) return;
  try {
    if (typeof window.uni?.navigateBack === 'function') {
      window.uni.navigateBack({delta: 1});
      roomExitDispatched = true;
      return;
    }
  } catch { /* The host can handle exit if the native navigation call fails. */ }
  if (!window.UniAppJSBridge) {
    if (!roomExitQueued) {
      roomExitQueued = true;
      document.addEventListener('UniAppJSBridgeReady', () => {
        roomExitQueued = false;
        notifyAppHost(event, detail);
      }, {once: true});
    }
    return;
  }
  if (typeof window.uni?.postMessage !== 'function' && window.parent === window) return;
  roomExitDispatched = true;
  notifyHost(event, detail);
}

// Native webviews need their own return control; the H5 host already has a bar.
function mountHostExit() {
  if (new URLSearchParams(location.search).get('host') !== '1' ||
      !window.plus || document.getElementById('wq-host-exit')) return;
  const button = document.createElement('button');
  button.id = 'wq-host-exit';
  button.className = 'wq-host-exit';
  button.type = 'button';
  button.textContent = '返回';
  button.addEventListener('click', () => {
    if (window.HamsterRoom?.returnToLearning) window.HamsterRoom.returnToLearning();
    else notifyAppHost('room-access-exit', {});
  });
  document.body.appendChild(button);
}

mountHostExit();
document.addEventListener('plusready', mountHostExit, {once: true});
async function prepareRoomPage() {
  const template = document.getElementById('room-presentation');
  if (!template) return;
  const ready = [...template.content.querySelectorAll('link')].map(link => new Promise(resolve => {
    link.addEventListener('load', resolve, {once:true});
    link.addEventListener('error', resolve, {once:true});
  }));
  document.head.append(template.content);
  template.remove();
  await Promise.all(ready);
}

await startProtectedHouse({embedded:true,prepareRoomPage,notifyHost:notifyAppHost});
