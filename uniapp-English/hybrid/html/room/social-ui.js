import {createVisibleTicker} from './visible-ticker.mjs';
import {createRequestId} from './request-id.mjs';
import {typingCandidate} from './dom.mjs';
import {openFriendVisit} from './social-visit.js';

export function createFriendsPanel({client,doc=document,beforeInvite=async()=>{},beforeOpen=()=>true,onVisiting=()=>{}}){
 const win=doc.defaultView,el=(tag,text,parent)=>{const node=doc.createElement(tag);if(tag==='button')node.type='button';if(text!==undefined)node.textContent=text;parent?.append(node);return node;};
 const trigger=el('button','朋友',doc.body);trigger.className='social-trigger';trigger.setAttribute('aria-label','打开朋友');
 const panel=el('section',undefined,doc.body);panel.className='social-panel';panel.hidden=true;panel.setAttribute('role','dialog');panel.setAttribute('aria-label','朋友和聊天');
 const header=el('header',undefined,panel);el('strong','我的朋友',header);const closeButton=el('button','关闭',header);
 const identity=el('div',undefined,panel);identity.className='social-id';const idLabel=el('span','我的ID：',identity),idValue=el('strong',client.identity.publicId,idLabel);const copy=el('button','复制ID',identity);
 const tabs=el('nav',undefined,panel),friendTab=el('button','好友',tabs),chatTab=el('button','聊天',tabs),inviteTab=el('button','参观邀请',tabs);
 const status=el('p','按完整 ID 添加认识的朋友。私聊须双方家长允许。',panel);status.className='social-status';status.setAttribute('role','status');
 const friendView=el('div',undefined,panel),chatView=el('div',undefined,panel),inviteView=el('div',undefined,panel);friendView.className='social-scroll';chatView.className='social-chat';inviteView.className='social-scroll';chatView.hidden=inviteView.hidden=true;
 const searchForm=el('form',undefined,friendView),search=el('input',undefined,searchForm),searchButton=el('button','搜索ID',searchForm);searchButton.type='submit';search.placeholder='例如 PET-012345ABCD';search.maxLength=20;search.setAttribute('aria-label','朋友的账号ID');
 const searchResult=el('div',undefined,friendView),requests=el('div',undefined,friendView),friends=el('div',undefined,friendView),blocks=el('details',undefined,friendView);el('summary','已屏蔽的账号',blocks);const blockList=el('div',undefined,blocks);
 requests.setAttribute('aria-label','好友申请列表');friends.setAttribute('aria-label','我的好友列表');inviteView.setAttribute('aria-label','参观邀请列表');
 const chatTitle=el('strong','先在好友列表选择“聊天”',chatView),history=el('div',undefined,chatView);history.className='social-messages';history.setAttribute('role','log');history.setAttribute('aria-label','聊天记录');
 const form=el('form',undefined,chatView),text=el('textarea',undefined,form),send=el('button','发送',form);text.maxLength=1000;text.rows=3;text.placeholder='和朋友说点什么（最多1000字）';text.setAttribute('aria-label','聊天消息');send.type='submit';send.disabled=text.disabled=true;
 const chatTools=el('div',undefined,chatView);chatTools.className='social-chat-tools';
 const clearChat=el('button','清空对话',chatTools);clearChat.disabled=true;
 const reportStatus=el('button','查看我的举报',chatTools);reportStatus.type='button';
 reportStatus.onclick=()=>void action(async()=>{
  const result=await client.request('reports');
  notice(result.items.length?result.items.map(item=>'消息 '+item.id+' · '+({pending:'待处理',reviewed:'已处理',dismissed:'已结案'}[item.state]||'已提交')).join('；'):'暂无举报记录');
 });
 let returnFocus=null,opened=false,disposed=false,busy=false,peerId=null,latest='0',messageRows=[],signature='',sending=false,view='friends',visit=null,chatGeneration=0,visitGeneration=0,openingVisit=false,visitAbort=null;
 const drafts=new Map(),pendingSends=new Map();
 const notice=message=>{if(!disposed)status.textContent=message;};
 const inviteState={pending:'已送达，等待同意',accepted:'已同意，可以参观',expired:'邀请已过期',declined:'对方已婉拒',revoked:'主人已结束邀请',left:'访客已离开'};
 const notifiedInvites=new Set();let lastBackgroundPoll=-Infinity;const inviteToast=el('section',undefined,doc.body);inviteToast.className='social-invite-toast';inviteToast.hidden=true;inviteToast.setAttribute('role','status');const inviteToastText=el('p','',inviteToast),inviteToastOpen=el('button','查看参观邀请',inviteToast),inviteToastHide=el('button','稍后',inviteToast);inviteToastOpen.onclick=()=>open('invites');inviteToastHide.onclick=()=>inviteToast.hidden=true;
 function showVisitNotice(message,invitation){
  inviteToastText.textContent=message;
  inviteToastOpen.hidden=!invitation;
  inviteToastHide.textContent=invitation?'稍后':'知道了';
  inviteToast.hidden=false;
 }
 const action=async fn=>{try{return await fn();}catch(error){notice(error.message);return null;}};
 function tab(next){view=next;friendView.hidden=next!=='friends';chatView.hidden=next!=='chat';inviteView.hidden=next!=='invites';for(const [button,name]of [[friendTab,'friends'],[chatTab,'chat'],[inviteTab,'invites']])button.setAttribute('aria-pressed',String(next===name));}
 function button(parent,label,callback){const button=el('button',label,parent);button.onclick=()=>void action(callback);return button;}
 function row(parent,title){const row=el('div',undefined,parent);row.className='social-person';el('strong',title,row);return row;}
 function paintMessages(){history.replaceChildren();for(const message of messageRows){const bubble=el('div',undefined,history);bubble.className=message.mine?'social-bubble mine':'social-bubble';el('p',message.text,bubble);el('small',new Date(message.sentAt).toLocaleString('zh-CN'),bubble);
  if(!message.mine){
   const choices=el('details',undefined,bubble);el('summary','举报消息',choices);
   for(const [reason,label] of [['harassment','不友善内容'],['privacy','索要个人信息'],['other','其他不适当内容']]){
    button(choices,label,async()=>{await client.post('report',{messageId:message.id,reason});choices.open=false;notice('举报已提交，可以在「查看我的举报」中查看处理结果。');});
   }
  }
 }history.scrollTop=history.scrollHeight;}
 let chatLocked=false,chatChecking=false,selectedPeer=null,clearing=false;
 function forgetChat(id){
  drafts.delete(id);pendingSends.delete(id);
  if(peerId!==id)return;
  ++chatGeneration;latest='0';messageRows=[];history.replaceChildren();text.value='';chatChecking=false;chatControls();
 }
 clearChat.onclick=()=>void action(async()=>{
  const selected=peerId;
  if(!selected||clearing||sending||!win.confirm('清空和这位好友的对话？双方都看不到这些消息了。已经提交的举报会单独处理。'))return;
  clearing=true;chatControls();
  try{
   await client.post('clear-chat',{peerId:selected});
   forgetChat(selected);if(peerId===selected)notice('已清空双方的聊天记录。');
  }finally{clearing=false;chatControls();}
 });
 const deniedPeers=new Set();
 function chatControls(){
  text.disabled=!peerId||chatLocked||deniedPeers.has(peerId);
  clearChat.disabled=!peerId||clearing||sending;
  text.disabled=text.disabled||clearing;
  send.disabled=text.disabled||sending;
 }
 const currentChat=(selected,serial)=>!disposed&&selected===peerId&&serial===chatGeneration;
 function chatError(error,selected,serial){
  const denied=error.status===403||error.code==='CHAT_DISABLED'||error.code==='CHAT_POLICY_REQUIRED';
  if(!currentChat(selected,serial)){
   // A late denial for another conversation must not expose its saved draft
   // or clear the text the child is writing to a different friend.
   if(!disposed&&denied&&selected!==peerId){deniedPeers.add(selected);forgetChat(selected);}
   return;
  }
  if(denied){
   deniedPeers.add(selected);chatLocked=true;
   forgetChat(selected);
   if(view==='chat')notice((error.message||'现在不能私聊。')+' 设置恢复后，点「聊天」再试。');
  }else if(view==='chat')notice(error.message||'聊天暂时没有连上，请再试一次。');
 }
 async function loadMessages(initial=false){
  if(!peerId||chatLocked||(!initial&&chatChecking))return;
  const selected=peerId,serial=chatGeneration;
  let result;
  try{result=await client.messages(selected,initial||latest==='0'?undefined:latest);}
  catch(error){chatError(error,selected,serial);return;}
  if(!currentChat(selected,serial))return;
  if(result.reset){messageRows=[];latest='0';history.replaceChildren();}
  if(initial){deniedPeers.delete(selected);chatChecking=false;chatControls();notice('对话最多保留 30 天。别发姓名和电话，遇到问题请举报。');}
  const seen=new Set(messageRows.map(message=>message.id));for(const message of result.messages)if(!seen.has(message.id)){seen.add(message.id);messageRows.push(message);}messageRows.sort((a,b)=>BigInt(a.id)<BigInt(b.id)?-1:BigInt(a.id)>BigInt(b.id)?1:0);messageRows=messageRows.slice(-300);const cursor=result.messages.at(-1)?.id;if(cursor&&BigInt(cursor)>BigInt(latest))latest=cursor;if(initial||result.messages.length)paintMessages();
 }
 async function chat(user){
  if(peerId)drafts.set(peerId,text.value);
  selectedPeer={publicId:user.publicId,name:user.name};peerId=user.publicId;const serial=++chatGeneration;
  latest='0';messageRows=[];history.replaceChildren();text.value=drafts.get(peerId)||'';
  chatTitle.textContent=user.name+' · '+user.publicId;
  tab('chat');chatLocked=false;chatChecking=true;chatControls();
  await loadMessages(true);
  if(serial===chatGeneration&&chatChecking){chatChecking=false;chatLocked=deniedPeers.has(peerId);chatControls();}
 }
 function retryChat(){
  if(!peerId||!chatLocked||chatChecking)return;
  void chat(selectedPeer);
 }
 async function refresh(){if(disposed||busy||doc.hidden)return;if(!opened&&win.performance.now()-lastBackgroundPoll<10000)return;lastBackgroundPoll=win.performance.now();busy=true;try{const state=await client.overview();if(disposed)return;const pendingInvites=state.invitations.filter(x=>x.direction==='received'&&x.state==='pending'),freshInvites=pendingInvites.filter(x=>!notifiedInvites.has(x.id));if(freshInvites.length){const message=freshInvites[0].name+'邀请你去家里参观，接受后即可进入。';if(opened)notice(message);else showVisitNotice(message,true);try{win.navigator.vibrate?.([60,40,60]);}catch{/* Text remains available when vibration is unsupported or disabled. */}}for(const item of pendingInvites)notifiedInvites.add(item.id);if(!pendingInvites.length&&!inviteToastOpen.hidden)inviteToast.hidden=true;const unread=state.friends.reduce((n,user)=>n+user.unread,0)+state.incoming.length+state.invitations.filter(item=>item.direction==='received'&&item.state==='pending').length;trigger.textContent=unread?'朋友 · '+unread:'朋友';
  const next=JSON.stringify(state);if(next!==signature){signature=next;friends.replaceChildren();requests.replaceChildren();blockList.replaceChildren();inviteView.replaceChildren();
   el('h3','好友申请',requests);if(!state.incoming.length)el('p','暂无新申请',requests);
   for(const user of state.incoming){const item=row(requests,user.name+' · '+user.publicId);button(item,'同意',async()=>{await client.post('respond',{peerId:user.publicId,accept:true});signature='';notice('已经成为好友');});button(item,'拒绝',async()=>{await client.post('respond',{peerId:user.publicId,accept:false});signature='';});}
   for(const user of state.outgoing)el('p','等待 '+user.name+' 同意好友申请',requests);
   el('h3','我的好友',friends);if(!state.friends.length)el('p','还没有好友，先搜索对方的ID吧。',friends);
   for(const user of state.friends){const item=row(friends,user.name+(user.unread?' · '+user.unread+'条新消息':''));el('small',user.publicId,item);button(item,'聊天',()=>chat(user));button(item,'邀请参观',async()=>{await beforeInvite();await client.post('invite',{peerId:user.publicId});signature='';tab('invites');notice('邀请已送达，在这里可以查看对方是否同意。');});const more=el('details',undefined,item);el('summary','更多',more);button(more,'移除好友',async()=>{if(!win.confirm('移除这位好友？双方的聊天记录会清空，参观邀请也会结束。'))return;await client.post('remove',{peerId:user.publicId});forgetChat(user.publicId);signature='';notice('已移除好友。重新聊天需要双方再次同意。');});button(more,'屏蔽',async()=>{if(!win.confirm('屏蔽这位好友？双方的聊天记录会清空，参观邀请也会结束。'))return;await client.post('block',{peerId:user.publicId,block:true});forgetChat(user.publicId);signature='';notice('已屏蔽该账号');});}
   for(const user of state.blocks){const item=row(blockList,user.name+' · '+user.publicId);button(item,'解除屏蔽',async()=>{await client.post('block',{peerId:user.publicId,block:false});signature='';});}
   el('h3','来访和参观',inviteView);if(!state.invitations.length)el('p','暂无有效邀请。好友发来邀请后，可在这里确认参观。',inviteView);
   for(const invitation of state.invitations){const item=row(inviteView,(invitation.direction==='sent'?'邀请 '+invitation.name+' 来我家':invitation.name+' 邀请我参观'));const active=['pending','accepted'].includes(invitation.state);
    el('small',(invitation.visiting?'正在参观':inviteState[invitation.state]||'邀请已结束')+(active?' · '+new Date(invitation.expiresAt).toLocaleTimeString('zh-CN')+' 到期':''),item);
    if(!active)continue;
    if(invitation.direction==='sent')button(item,'结束邀请',async()=>{await client.post('invitation',{id:invitation.id,action:'revoke'});signature='';notice('邀请已结束。好友将离开参观页。');});
    else{button(item,invitation.state==='accepted'?'再次参观':'接受并参观',async()=>{if(openingVisit||disposed)return;openingVisit=true;const serial=++visitGeneration;try{if(invitation.state==='pending')await client.post('invitation',{id:invitation.id,action:'accept'});if(disposed||serial!==visitGeneration)return;if(visit)await visit.close();onVisiting(true);close();visitAbort=new win.AbortController();const next=await openFriendVisit({client,id:invitation.id,doc,signal:visitAbort.signal,isActive:()=>!disposed&&serial===visitGeneration,onClose:message=>{visit=null;onVisiting(false);if(message&&!disposed){notice(message);showVisitNotice(message,false);}}});if(disposed||serial!==visitGeneration)await next.close();else visit=next;signature='';}catch(error){onVisiting(false);if(!disposed&&serial===visitGeneration)open('invites');throw error;}finally{openingVisit=false;}});if(invitation.state==='pending')button(item,'暂不参观',async()=>{await client.post('invitation',{id:invitation.id,action:'decline'});signature='';notice('已婉拒这次邀请');});}
   }
  }
  if(opened&&view==='chat'&&peerId){if(!state.friends.some(user=>user.publicId===peerId)){forgetChat(peerId);peerId=null;selectedPeer=null;chatLocked=false;chatChecking=false;text.value='';messageRows=[];history.replaceChildren();chatControls();notice('好友关系已变化，暂时不能继续聊天。');}else await loadMessages();}
 }catch(error){if(opened)notice(error.message);}finally{busy=false;}}
 searchForm.onsubmit=event=>{event.preventDefault();void action(async()=>{searchButton.disabled=true;try{const result=await client.search(search.value);searchResult.replaceChildren();const user=result.user,item=row(searchResult,user.name+' · '+user.publicId);if(user.self)el('p','这是你自己的账号',item);else if(user.relation==='accepted')button(item,'聊天',()=>chat(user));else button(item,'添加朋友',async()=>{await client.post('request',{peerId:user.publicId});notice('申请已发送，等待对方同意。');signature='';});}finally{searchButton.disabled=false;}});};
 form.onsubmit=event=>{
  event.preventDefault();
  if(sending||chatLocked||deniedPeers.has(peerId)||!peerId||!text.value.trim())return;
  sending=true;chatControls();
  const selected=peerId,serial=chatGeneration,content=text.value;
  let pendingSend=pendingSends.get(selected);
  if(!pendingSend||pendingSend.text!==content){pendingSend={text:content,id:createRequestId(win.crypto)};pendingSends.set(selected,pendingSend);}
  const clientId=pendingSend.id;
  void action(async()=>{
   try{
    const result=await client.send(selected,content,clientId);
    // Switching away and back is fine. A cleared conversation is not.
    if(pendingSends.get(selected)?.id!==clientId)return;
    pendingSends.delete(selected);
    if(drafts.get(selected)===content)drafts.delete(selected);
    if(disposed||peerId!==selected||chatLocked||deniedPeers.has(selected))return;
    if(text.value===content)text.value='';
    if(!messageRows.some(message=>message.id===result.message.id))messageRows.push(result.message);
    paintMessages();notice('消息已发送');
   }catch(error){chatError(error,selected,serial);}
   finally{sending=false;if(!disposed)chatControls();}
  });
 };
 copy.onclick=()=>void action(async()=>{try {
    if(win.navigator.clipboard?.writeText){
      await win.navigator.clipboard.writeText(client.identity.publicId);notice('ID已复制，可以分享给朋友');return;
    }
  } catch { /* Some webviews disallow clipboard access. Keep the ID selectable. */ }
  const selection=win.getSelection?.();
  if(selection){const range=doc.createRange();range.selectNodeContents(idValue);selection.removeAllRanges();selection.addRange(range);}
  notice('长按或右键上面的 ID，选择“复制”。');});
 function open(next){if(disposed||beforeOpen()===false)return;lastBackgroundPoll=-Infinity;if(!opened)returnFocus=doc.activeElement;opened=true;panel.hidden=false;inviteToast.hidden=true;closeButton.focus({preventScroll:true});if(next)tab(['friends','chat','invites'].includes(next)?next:'friends');if(view==='chat')retryChat();void refresh();}
 function close(){opened=false;panel.hidden=true;const back=returnFocus?.isConnected&&returnFocus.getClientRects().length?returnFocus:(doc.querySelector('[data-room-action="friends"]')||trigger);returnFocus=null;back.focus?.({preventScroll:true});}
 trigger.onclick=()=>opened?close():open();closeButton.onclick=close;friendTab.onclick=()=>tab('friends');chatTab.onclick=()=>{tab('chat');retryChat();};inviteTab.onclick=()=>tab('invites');
 const escape=event=>{if(event.key==='Escape'&&!event.defaultPrevented&&!typingCandidate(event)&&opened)close();};doc.addEventListener('keydown',escape);tab('friends');
 const ticker=createVisibleTicker({doc,interval:2500,onTick:()=>void refresh(),onVisible:()=>{lastBackgroundPoll=-Infinity;void refresh();}});void refresh();
 return {open,close,dispose(){disposed=true;visitAbort?.abort();++visitGeneration;++chatGeneration;ticker.dispose();doc.removeEventListener('keydown',escape);void visit?.close();panel.remove();trigger.remove();inviteToast.remove();}};
}
