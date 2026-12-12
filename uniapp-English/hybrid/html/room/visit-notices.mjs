// Optional invalidation channel. Fallback polling remains active throughout.
// The protocol contains a short lived nonce, never a room or learning token.
export function watchVisitChanges({doc,base,issue,onUpdate}) {
  const win=doc.defaultView;
  if (!win?.WebSocket) return ()=>{};
  let stopped=false, serial=0, socket=null, retry, backoff=1000, timer;
  const later=()=>{
    if (stopped||doc.hidden) return;
    win.clearTimeout(retry);
    retry=win.setTimeout(connect,backoff);
    backoff=Math.min(45000,backoff*2);
  };
  async function connect(){
    if (stopped||doc.hidden||socket) return;
    const turn=++serial;
    try {
      const url=new URL('/api/v1/social/updates',base);
      if(!['http:','https:'].includes(url.protocol))return;
      url.protocol=url.protocol==='https:'?'wss:':'ws:';
      const {protocol}=await issue();
      if(turn!==serial||doc.hidden||stopped||!/^wq\.[0-9a-f]{48}$/.test(protocol))return;
      const ws=socket=new win.WebSocket(url.href,protocol);
      ws.onopen=()=>{if(turn===serial)backoff=1000;};
      ws.onmessage=event=>{
        if(turn!==serial||event.data!=='refresh'||timer!=null)return;
        timer=win.setTimeout(()=>{timer=null;if(turn===serial&&!doc.hidden)onUpdate();},65);
      };
      ws.onclose=()=>{if(turn===serial){socket=null;later();}};
      ws.onerror=()=>ws.close();
    } catch {if(turn===serial)later();}
  }
  function pause(){
    serial++;win.clearTimeout(timer);timer=null;
    win.clearTimeout(retry);socket?.close();socket=null;
  }
  function visibility(){if(doc.hidden)pause();else void connect();}
  doc.addEventListener('visibilitychange',visibility);
  void connect();
  return ()=>{stopped=true;pause();doc.removeEventListener('visibilitychange',visibility);};
}
