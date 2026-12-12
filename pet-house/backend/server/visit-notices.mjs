import { randomBytes } from 'node:crypto';
import { WebSocketServer } from 'ws';

// A socket can only invalidate its own cached roster. All reads and actions
// still require the authenticated HTTP service and current invitation.
export function createVisitNotices({now=Date.now, max=3000}={}) {
  const tickets=new Map(), clients=new Map(), pending=new Set();
  const sockets=new WebSocketServer({noServer:true,perMessageDeflate:false,maxPayload:128});
  let flush;
  function prune() {
    for (const [key,ticket] of tickets) if (ticket.expires<=now()) tickets.delete(key);
  }
  function issue(account,origin) {
    prune();
    if (tickets.size>=max) throw Object.assign(Error('来访通知忙，请稍后重试'),{status:503});
    const key='wq.'+randomBytes(24).toString('hex');
    tickets.set(key,{account,origin,expires:now()+10000});
    return {ok:true,protocol:key};
  }
  function wake(account) {
    if (!clients.has(account)) return;
    pending.add(account);
    flush??=setTimeout(()=>{
      flush=null;
      for (const key of pending) {
        for (const socket of clients.get(key)||[]) {
          if (socket.readyState===1 && socket.bufferedAmount===0) socket.send('refresh');
        }
      }
      pending.clear();
    },65);
  }
  function drop(account) {
    for (const [id,entry] of tickets) if (entry.account===account) tickets.delete(id);
    for (const socket of clients.get(account)||[]) socket.terminate();
    pending.delete(account);
  }
  function attach(server,publicOrigin) {
    server.on('upgrade',(req,stream,head)=>{
      stream.on('error',()=>stream.destroy());
      const key=req.headers['sec-websocket-protocol'];
      const ticket=tickets.get(key);
      const port=server.address()?.port;
      const hosts=['127.0.0.1:'+port,'localhost:'+port];
      if (publicOrigin) hosts.push(new URL(publicOrigin).host);
      if (req.url!=='/api/v1/social/updates'||!hosts.includes(req.headers.host)||!ticket||
          ticket.expires<=now()||ticket.origin!==req.headers.origin||sockets.clients.size>=max||
          (clients.get(ticket.account)?.size??0)>=8) return stream.destroy();
      tickets.delete(key);
      sockets.handleUpgrade(req,stream,head,ws=>{
        const group=clients.get(ticket.account)??new Set();
        group.add(ws); clients.set(ticket.account,group);
        const lifetime=setTimeout(()=>ws.terminate(),300000);
        lifetime.unref();
        ws.on('message',()=>ws.terminate());
        ws.on('error',()=>ws.terminate());
        ws.once('close',()=>{
          clearTimeout(lifetime);
          group.delete(ws);
          if (!group.size) clients.delete(ticket.account);
        });
      });
    });
  }
  function close(){
    clearTimeout(flush);tickets.clear();pending.clear();
    for (const ws of sockets.clients) ws.terminate();
    sockets.close();
  }
  return {issue,attach,drop,wake,close};
}
