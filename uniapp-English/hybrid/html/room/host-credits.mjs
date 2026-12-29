const params = new URLSearchParams(location.search);
// Capture before redeem clears the one-use fragment. Older installed hosts
// still send their reward list in the search string.
const pendingPayload = new URLSearchParams((location.hash || '').slice(1)).get('pending') ?? params.get('pending');
function readPendingFromUrl() {
  const raw = pendingPayload;
  if (!raw) return [];
  try {
    let data;try{data=JSON.parse(raw);}catch{data=JSON.parse(decodeURIComponent(raw));}
    return Array.isArray(data) ? data : Array.isArray(data?.events) ? data.events : [];
  } catch {
    return [];
  }
}

export async function applyPendingCredits(api) {
  const events = readPendingFromUrl();
  const eventIds = [];
  const seen = new Set();
  let failed = 0;
  let earnedHint = 0;
  for (const event of events.slice(0, 20)) {
    const eventId = event?.eventId;
    if (typeof eventId !== 'string' || !eventId || eventId.length > 128) continue;
    if (seen.has(eventId)) continue;
    seen.add(eventId);
    try {
      const learned = Number(event.learned) || 0;
      const reviewed = Number(event.reviewed) || 0;
      const result = await api.creditLearning({
        eventId,
        learned,
        reviewed,
        ...(Number.isSafeInteger(event.activeSeconds) ? { activeSeconds: event.activeSeconds } : {}),
        checkIn: Boolean(event.checkIn),
      });
      if (result?.ok) {
        eventIds.push(eventId);
        if (result.code !== 'ALREADY_CLAIMED' && result.code !== 'ALREADY_APPLIED') {
          earnedHint += learned * 10 + reviewed * 5;
        }
      } else {
        failed += 1;
      }
    } catch {
      failed += 1;
    }
  }
  return { applied: eventIds.length, failed, earnedHint, eventIds };
}

export function notifyHost(event, detail) {
  const hostId=params.get('roomHostId');
  const data={event,detail,...(/^[a-z0-9]{1,20}-[a-z0-9]{1,20}$/.test(hostId||'')?{hostId}:{})};
  try {
    window.parent?.postMessage?.(
      { protocolVersion: 1, type: 'event', ...data },
      '*',
    );
  } catch {
    /* ignore */
  }
  if (params.get('mobileHost') === 'wechat' && /micromessenger/i.test(navigator.userAgent)) {
    void loadWeChatBridge().then(api => api?.postMessage({data})).catch(() => {});
    return;
  }
  const send=()=>{try{window.uni?.postMessage?.({data});}catch{}};
  if(window.UniAppJSBridge)send();
  else if(window.uni)document.addEventListener('UniAppJSBridgeReady',send,{once:true});
}

let wechatBridge;
function loadWeChatBridge() {
  if (window.wx?.miniProgram?.postMessage) return Promise.resolve(window.wx.miniProgram);
  wechatBridge ??= new Promise(resolve => {
    const script = document.createElement('script');
    script.src = 'https://res.wx.qq.com/open/js/jweixin-1.6.0.js';
    script.onload = () => resolve(window.wx?.miniProgram);
    script.onerror = () => { wechatBridge = undefined; resolve(undefined); };
    document.head.append(script);
  });
  return wechatBridge;
}

