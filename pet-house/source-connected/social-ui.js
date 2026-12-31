import {createVisibleTicker} from './visible-ticker.mjs';
import {createRequestId} from './request-id.mjs';
import {typingCandidate} from './dom.mjs';
import {openFriendVisit} from './social-visit.js';

export function createFriendsPanel({client,doc=document,beforeInvite=async()=>{},beforeOpen=()=>true,onVisiting=()=>{}}){
 const win=doc.defaultView,el=(tag,text,parent)=>{const node=doc.createElement(tag);if(tag==='button')node.type='button';if(text!==undefined)node.textContent=text;parent?.append(node);return node;};
 const trigger=el('button','朋友',doc.body);trigger.className='social-trigger';trigger.setAttribute('aria-label','打开朋友');
 const panel=el('section',undefined,doc.body);panel.className='social-panel';panel.hidden=true;panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','朋友和聊天');
 const header=el('header',undefined,panel);el('strong','我的朋友',header);const closeButton=el('button','关闭',header);
 const identity=el('div',undefined,panel);identity.className='social-id';const idLabel=el('span','我的ID：',identity),idValue=el('strong',client.identity.publicId,idLabel);const copy=el('button','复制ID',identity);
 const tabs=el('nav',undefined,panel),friendTab=el('button','好友',tabs),chatTab=el('button','聊天',tabs),inviteTab=el('button','参观邀请',tabs);
 const status=el('p','按完整 ID 添加认识的朋友。私聊须双方家长允许。',panel);status.className='social-status';status.setAttribute('role','status');
 const friendView=el('div',undefined,panel),chatView=el('div',undefined,panel),inviteView=el('div',undefined,panel);friendView.className='social-scroll';chatView.className='social-chat';inviteView.className='social-scroll';chatView.hidden=inviteView.hidden=true;
 const searchForm=el('form',undefined,friendView),search=el('input',undefined,searchForm),searchButton=el('button','搜索ID',searchForm);searchButton.type='submit';search.placeholder='例如 PET-012345ABCD';search.maxLength=20;search.setAttribute('aria-label','朋友的账号ID');
 const searchResult=el('div',undefined,friendView),requests=el('div',undefined,friendView),friends=el('div',undefined,friendView),blocks=el('details',undefined,friendView);el('summary','已屏蔽的账号',blocks);const blockList=el('div',undefined,blocks);
 requests.setAttribute('aria-label','好友申请列表');friends.setAttribute('aria-label','我的好友列表');inviteView.setAttribute('aria-label','参观邀请列表');
 const chatTitle=el('strong','先在好友列表选择“聊天”',chatView),history=el('div',undefined,chatView);history.className='social-messages';history.setAttribute('role','log');history.setAttribute('aria-label','聊天记录');
 const form=el('form',undefined,chatView),text=el('textarea',undefined,form),send=el('button','发送',form);text.maxLength=2000;text.rows=3;text.placeholder='和朋友说点什么（最多1000字）';text.setAttribute('aria-label','聊天消息');send.type='submit';send.disabled=text.disabled=true;
 // Detect common contact formats locally only. The warning never echoes
 // the matched text and editing a draft never sends it.
 const sensitive=el('div',undefined,form);
 sensitive.className='social-private-note';sensitive.hidden=true;
 form.insertBefore(sensitive,send);
 el('span','这句话里可能有电话或邮箱，先保护好自己的信息。',sensitive).setAttribute('role','status');
 const redact=el('button','隐去联系方式',sensitive);
 const countHint=el('small','',form);countHint.setAttribute('role','status');
 const maskContacts=value=>value
  .replace(/[A-Za-z0-9._+%-]{1,64}@[A-Za-z0-9.-]{1,120}\.[A-Za-z]{2,24}/g,'（已隐去邮箱）')
  .replace(/(?:\+?86[ -]?)?1[3-9](?:[ -]?\d){9}/g,'（已隐去电话）');
 function updateDraftHelp(){
  const length=[...text.value].length;
  const match=!text.disabled && maskContacts(text.value)!==text.value;
  sensitive.hidden=!match;
  countHint.textContent=text.disabled||length<900?'':length>1000?'还有 '+(length-1000)+' 个字符需要删减。':'还可写 '+(1000-length)+' 个字符。';
 }
 text.addEventListener('input',updateDraftHelp);
 redact.onclick=()=>{
  if(text.disabled)return;
  text.value=maskContacts(text.value);
  updateDraftHelp();text.focus();
  notice('已在本机替换，请再检查一下，还没有发送。');
 };
 const chatTools=el('div',undefined,chatView);chatTools.className='social-chat-tools';
 const clearChat=el('button','清空对话',chatTools);clearChat.disabled=true;
 const results=el('details',undefined,chatView);results.hidden=true;el('summary','举报进度',results);const rows=el('ol',undefined,results);
 const reportStatus=el('button','查看我的举报',chatTools);reportStatus.type='button';
 reportStatus.onclick=()=>void action(async()=>{
  const serial=chatGeneration;
  let result;
  try{result=await client.request('reports');}
  catch(error){if(!disposed&&!doc.hidden&&opened&&view==='chat'&&serial===chatGeneration)notice(error.message||'暂时查不到举报进度。');return;}
  if(disposed||doc.hidden||!opened||view!=='chat'||serial!==chatGeneration)return;
  rows.replaceChildren();
  for(const item of result.items)el('li',new Date(item.createdAt).toLocaleString('zh-CN')+' · 尾号 '+String(item.id).slice(-5)+' · '+({pending:'待处理',reviewed:'已处理',dismissed:'已结案'}[item.state]||'已提交'),rows);
  results.hidden=!result.items.length;results.open=!results.hidden;notice(results.hidden?'暂无举报记录':'最近的处理状态已列出。');
 });
 let returnFocus=null,opened=false,disposed=false,busy=false,peerId=null,latest='0',messageRows=[],signature='',view='friends',visit=null,chatGeneration=0,visitGeneration=0,openingVisit=false,visitAbort=null;
 const drafts=new Map(),pendingSends=new Map(),sendingTo=new Set(),clearingFor=new Set();
 const notice=message=>{if(!disposed)status.textContent=message;};
 const inviteState={pending:'已发出，等待同意',accepted:'已同意，可以参观',expired:'邀请已过期',declined:'对方已婉拒',revoked:'主人已结束邀请',left:'访客已离开'};
 let visibilityCycle=0,announcedInvite=null;
 const notifiedInvites=new Set();let lastBackgroundPoll=-Infinity;const inviteToast=el('section',undefined,doc.body);inviteToast.className='social-invite-toast';inviteToast.hidden=true;inviteToast.setAttribute('role','status');const inviteToastText=el('p','',inviteToast),inviteToastOpen=el('button','查看参观邀请',inviteToast),inviteToastHide=el('button','稍后',inviteToast);inviteToastOpen.onclick=()=>open('invites');inviteToastHide.onclick=()=>inviteToast.hidden=true;
 function showVisitNotice(message,invitation){
  inviteToastText.textContent=message;
  inviteToastOpen.hidden=!invitation;
  inviteToastHide.textContent=invitation?'稍后':'知道了';
  inviteToast.hidden=false;
 }
 const action=async fn=>{try{return await fn();}catch(error){notice(error.message);return null;}};
 function tab(next){if(view==='chat'&&next!=='chat')hideConversation();view=next;friendView.hidden=next!=='friends';chatView.hidden=next!=='chat';inviteView.hidden=next!=='invites';for(const [button,name]of [[friendTab,'friends'],[chatTab,'chat'],[inviteTab,'invites']])button.setAttribute('aria-pressed',String(next===name));}
 function button(parent,label,callback){const button=el('button',label,parent);button.onclick=()=>void action(callback);return button;}
 function row(parent,title){const row=el('div',undefined,parent);row.className='social-person';el('strong',title,row);return row;}
 const latestLink=el('button','查看最新消息',chatView);
 latestLink.hidden=true;
 chatView.insertBefore(latestLink,form);
 latestLink.onclick=()=>{latestLink.hidden=true;void chat(selectedPeer);};
 const nearBottom=()=>history.scrollHeight-history.scrollTop-history.clientHeight<18;
 function withExpiry(message,requestedAt){
  if(!Number.isFinite(message.remainingMs))return message;
  const visibleUntil=requestedAt+Math.min(30*86400000,message.remainingMs);
  return visibleUntil>win.performance.now()?{...message,visibleUntil}:null;
 }
 function expireMessages(){
  if(!opened||view!=='chat'||!messageRows.length)return;
  const now=win.performance.now();
  const live=messageRows.filter(message=>!Number.isFinite(message.visibleUntil)||now<message.visibleUntil);
  if(live.length===messageRows.length)return;
  const focused=history.contains(doc.activeElement);
  messageRows=live;hasOlder=false;
  paintMessages();
  if(!live.length){latest='0';latestLink.hidden=true;}
  if(focused&&doc.activeElement===doc.body)chatTab.focus({preventScroll:true});
 }
 function paintMessages(older=false){
  const focused=history.contains(doc.activeElement)?doc.activeElement:null;
  const anchor=history.scrollHeight-history.scrollTop;
  const previous=history.scrollTop;
  const openMenu=history.querySelector('details[open]')?.parentElement;
  const preserve=!older&&history.childElementCount>0&&(!nearBottom()||openMenu);
  const old=new Map([...history.querySelectorAll('[data-message-id]')].map(n=>[n.dataset.messageId,n]));
  history.replaceChildren();if(hasOlder)history.append(previousPage);for(const message of messageRows){const existing=old.get(message.id);if(existing){history.append(existing);continue;}
   const bubble=el('div',undefined,history);bubble.dataset.messageId=message.id;bubble.className=message.mine?'social-bubble mine':'social-bubble';el('p',message.text,bubble);el('small',new Date(message.sentAt).toLocaleString('zh-CN'),bubble);
  if(!message.mine){
   const choices=el('details',undefined,bubble),summary=el('summary','举报消息',choices);
   let reporting=false;
   for(const [reason,label] of [['harassment','不友善内容'],['privacy','索要个人信息'],['other','其他不适当内容']]){
    button(choices,label,async()=>{
     if(reporting || doc.hidden || !opened || view!=='chat' || !history.contains(bubble))return;
     const peer=peerId,serial=chatGeneration;
     const live=()=>currentChat(peer,serial)&&opened&&!doc.hidden&&view==='chat'&&history.contains(bubble);
     const keyboard=doc.activeElement?.matches?.(':focus-visible') && choices.contains(doc.activeElement);
     reporting=true;
     const controls=[...choices.querySelectorAll('button')];
     for(const btn of controls)btn.disabled=true;
     try{
      await client.post('report',{messageId:message.id,reason});
      if(!live())return;
      choices.open=false;
      summary.textContent='这条已举报';
      choices.replaceChildren(summary);
      button(choices,'查看处理结果',()=>reportStatus.click());
      notice('举报已提交，可以在「查看我的举报」中查看处理结果。');
      if(keyboard&&doc.activeElement===doc.body)summary.focus({preventScroll:true});
     }catch(error){
      reporting=false;
      if(!live())return;
      for(const btn of controls)btn.disabled=false;
      notice(error.message||'举报未能确认，请稍后重试。');
      if(keyboard&&doc.activeElement===doc.body)controls.find(btn=>btn.textContent===label)?.focus({preventScroll:true});
     }
    });
   }
  }
 }
  if(focused?.isConnected&&history.contains(focused)&&!focused.disabled)focused.focus({preventScroll:true});
  history.scrollTop=older?Math.max(0,history.scrollHeight-anchor):preserve?previous:history.scrollHeight;
  if(preserve)latestLink.hidden=false;
 }
 let hasOlder=false,reading=false;
 const previousPage=el('button','查看更早的消息');previousPage.onclick=()=>void loadMessages(false,true);
 function hideConversation(){
  latestLink.hidden=true;
  rows.replaceChildren();results.hidden=true;results.open=false;
  if(peerId&&!chatLocked&&!chatChecking)drafts.set(peerId,text.value);
  ++chatGeneration;
  latest='0';messageRows=[];history.replaceChildren();text.value='';hasOlder=false;
  chatChecking=!!peerId;chatControls();
 }
 let chatLocked=false,chatChecking=false,selectedPeer=null;
 function forgetChat(id,{removed=false}={}){
  drafts.delete(id);pendingSends.delete(id);
  if(peerId!==id)return;
  if(removed){
   peerId=null;selectedPeer=null;chatLocked=false;
   chatTitle.textContent='先在好友列表选择“聊天”';
   if(opened&&view==='chat')notice('好友关系已变化，暂时不能继续聊天。');
  }
  ++chatGeneration;latest='0';hasOlder=false;latestLink.hidden=true;messageRows=[];history.replaceChildren();text.value='';chatChecking=false;chatControls();
 }
 clearChat.onclick=()=>void action(async()=>{
  const selected=peerId;
  if(!selected||clearingFor.has(selected)||sendingTo.has(selected)||!win.confirm('清空和这位好友的对话？双方都看不到这些消息了。已经提交的举报会单独处理。'))return;
  clearingFor.add(selected);chatControls();
  try{
   await client.post('clear-chat',{peerId:selected});
   const checking=chatChecking;
   forgetChat(selected);
   if(peerId===selected){
    if(checking){
     chatChecking=true;
     if(opened&&view==='chat'&&!doc.hidden)retryChat();
    }
    notice('已清空双方的聊天记录。');
   }
  }finally{clearingFor.delete(selected);chatControls();}
 });
 const deniedPeers=new Set();
 function chatControls(){
  text.disabled=!peerId||chatLocked||chatChecking||deniedPeers.has(peerId);
  const clearing=clearingFor.has(peerId),sending=sendingTo.has(peerId);
  clearChat.disabled=!peerId||chatChecking||clearing||sending;
  text.disabled=text.disabled||clearing;
  send.disabled=text.disabled||sending;
  updateDraftHelp();
 }
 const currentChat=(selected,serial)=>!disposed&&selected===peerId&&serial===chatGeneration;
 function chatError(error,selected,serial){
  const denied=error.status===401||error.status===403||error.code==='CHAT_DISABLED'||error.code==='CHAT_POLICY_REQUIRED';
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
 async function confirmRendered(selected,serial){
  if(!client.markRead||reading||!opened||doc.hidden||view!=='chat'||!currentChat(selected,serial))return;
  const rect=history.getBoundingClientRect();
  const visible=new Set([...history.querySelectorAll('[data-message-id]')].filter(item=>{
    const bounds=item.getBoundingClientRect();
    return bounds.height>0&&bounds.bottom>Math.max(0,rect.top)&&bounds.top<Math.min(win.innerHeight,rect.bottom);
  }).map(item=>item.dataset.messageId));
  const ids=messageRows.filter(m=>!m.mine&&m.unread&&visible.has(m.id)).slice(0,100).map(m=>m.id);
  if(!ids.length)return;
  reading=true;
  try{
   await client.markRead(selected,ids);
   if(currentChat(selected,serial)){
    const read=new Set(ids);
    for(const m of messageRows)if(read.has(m.id))m.unread=false;
   }
  }catch(error){if(error.status===401||error.status===403)chatError(error,selected,serial);}
  finally{reading=false;}
 }
 let scrollTimer;
 history.addEventListener('scroll',()=>{
  win.clearTimeout(scrollTimer);
  scrollTimer=win.setTimeout(()=>{if(peerId)void confirmRendered(peerId,chatGeneration);},100);
 });
 async function loadMessages(initial=false,older=false){
  if(!opened||doc.hidden||view!=='chat'||!peerId||chatLocked||(!initial&&chatChecking))return;
  const selected=peerId,serial=chatGeneration,first=messageRows[0]?.id,requestedAt=win.performance.now();
  if(older&&(!first||!hasOlder||previousPage.disabled))return;
  if(older)previousPage.disabled=true;
  let result;
  try{result=await client.messages(selected,initial||older||latest==='0'?undefined:latest,older?first:undefined);}
  catch(error){
   chatError(error,selected,serial);
   if(initial&&currentChat(selected,serial)){chatLocked=true;chatChecking=false;chatControls();notice('暂时无法确认聊天权限，请点「聊天」重试。');}
   return;
  }finally{if(older)previousPage.disabled=false;}
  if(!currentChat(selected,serial)||!opened||view!=='chat'||(older&&first!==messageRows[0]?.id))return;
  if(result.reset){messageRows=[];latest='0';history.replaceChildren();hasOlder=false;}
  if(initial){
   deniedPeers.delete(selected);chatChecking=false;text.value=drafts.get(selected)||'';chatControls();
   notice('对话最多保留 30 天。别发姓名和电话，遇到问题请举报。');
  }
  if(typeof result.hasOlder==='boolean')hasOlder=result.hasOlder;
  const seen=new Set(messageRows.map(m=>m.id));
  const additions=result.messages.filter(m=>!seen.has(m.id));
  if(!initial&&!older&&!result.reset&&messageRows.length+additions.length>300&&(!nearBottom()||history.querySelector('details[open]')||!latestLink.hidden)){
    latestLink.hidden=false;
    await confirmRendered(selected,serial);
    return;
  }
  for(const message of additions)if(!seen.has(message.id)){
   seen.add(message.id);
   const fresh=withExpiry(message,requestedAt);
   if(fresh)messageRows.push(fresh);
  }
  messageRows.sort((a,b)=>BigInt(a.id)<BigInt(b.id)?-1:BigInt(a.id)>BigInt(b.id)?1:0);
  // Keep a bounded history for long chats. Older pages may be fetched
  // again without marking skipped rows read.
  if(older&&messageRows.length>300){messageRows=messageRows.slice(0,300);latestLink.hidden=false;latest=messageRows.at(-1).id;}
  if(!older&&messageRows.length>300){messageRows=messageRows.slice(-300);hasOlder=true;}
  const cursor=result.messages.at(-1)?.id;if(cursor&&BigInt(cursor)>BigInt(latest))latest=cursor;
  if(initial||older||additions.length||result.reset)paintMessages(older);
  await confirmRendered(selected,serial);
 }
 async function chat(user){
  if(!user)return;
  hideConversation();
  selectedPeer={publicId:user.publicId,name:user.name};peerId=user.publicId;
  chatTitle.textContent=user.name+' · '+user.publicId;
  tab('chat');chatLocked=false;chatChecking=true;chatControls();
  notice('正在确认聊天权限…');
  await loadMessages(true);
 }
 function retryChat(){
  if(!peerId||(!chatLocked&&!chatChecking))return;
  void chat(selectedPeer);
 }
 el('h3','我的好友',friends);
 const inviting=new Set(),awaitingList=new Map();
 const friendRows=new Map(),emptyFriends=el('p','还没有好友，先搜索对方的ID吧。',friends);
 function syncFriends(users){
  emptyFriends.hidden=users.length>0;
  const ids=new Set(users.map(x=>x.publicId));
  for(const [id,record] of friendRows)if(!ids.has(id)){
   if(record.item.contains(doc.activeElement))friendTab.focus({preventScroll:true});
   record.item.remove();friendRows.delete(id);forgetChat(id,{removed:true});
  }
  for(const user of users){
   const id=user.publicId;let record=friendRows.get(id);
   if(!record){
    const item=row(friends,'');
    record={item,user};friendRows.set(id,record);el('small',id,item);
    button(item,'聊天',()=>chat(record.user));const invite=button(item,'邀请参观',async()=>{
     if(inviting.has(id))return;
     inviting.add(id);invite.disabled=true;
     try{
      await beforeInvite();if(!opened||disposed)return;
      const receipt=await client.post('invite',{peerId:id});signature='';
      if(receipt?.id)awaitingList.set(receipt.id,Date.now());
      if(!opened||disposed)return;
      inviteView.replaceChildren();el('p','正在核对邀请…',inviteView);
      tab('invites');notice('邀请已发出，等待对方确认。');await refresh();
     }finally{inviting.delete(id);invite.disabled=false;}
    });const more=el('details',undefined,item);el('summary','更多',more);button(more,'移除好友',async()=>{if(!win.confirm('移除这位好友？双方的聊天记录会清空，参观邀请也会结束。'))return;await client.post('remove',{peerId:id});forgetChat(id,{removed:true});resetSearch();signature='';void refresh();notice('已移除好友。重新聊天需要双方再次同意。');});button(more,'屏蔽',async()=>{if(!win.confirm('屏蔽这位好友？双方的聊天记录会清空，参观邀请也会结束。'))return;await client.post('block',{peerId:id,block:true});forgetChat(id,{removed:true});resetSearch();signature='';void refresh();notice('已屏蔽该账号');});
   }
   record.user=user;
   const label=user.name+(user.unread?' · '+user.unread+'条新消息':'');
   const strong=record.item.querySelector('strong');
   if(strong.textContent!==label)strong.textContent=label;
  }
 }
 function clearInvitationPrompt(){
  if(!inviteToastOpen.hidden)inviteToast.hidden=true;
  if(announcedInvite&&status.textContent===announcedInvite.message)notice('');
  announcedInvite=null;
 }
 async function refresh(){
  if(disposed||busy||doc.hidden)return;
  if(!opened&&win.performance.now()-lastBackgroundPoll<10000)return;
  const cycle=visibilityCycle;
  lastBackgroundPoll=win.performance.now();busy=true;
  try{
   const state=await client.overview();
   if(disposed||doc.hidden||cycle!==visibilityCycle)return;
   const pendingInvites=state.invitations.filter(x=>x.direction==='received'&&x.state==='pending');
   const live=new Set(pendingInvites.map(item=>item.id));
   if(announcedInvite&&!live.has(announcedInvite.id))clearInvitationPrompt();
   const fresh=pendingInvites.find(item=>!notifiedInvites.has(item.id));
   if(fresh){
    const message=fresh.name+'邀请你去家里参观，接受后即可进入。';
    announcedInvite={id:fresh.id,message};
    if(opened)notice(message);else showVisitNotice(message,true);
    try{win.navigator.vibrate?.([60,40,60]);}catch{/* Text remains available without vibration. */}
   }
   for(const id of notifiedInvites)if(!live.has(id))notifiedInvites.delete(id);
   for(const id of live)notifiedInvites.add(id);
   const unread=state.friends.reduce((n,user)=>n+user.unread,0)+state.incoming.length+pendingInvites.length;
   trigger.textContent=unread?'朋友 · '+unread:'朋友';
  trigger.setAttribute('aria-label',unread?'打开朋友，'+state.incoming.length+' 条申请，'+pendingInvites.length+' 个参观邀请，'+state.friends.reduce((n,u)=>n+u.unread,0)+' 条新消息':'打开朋友');
  const next=JSON.stringify(state);if(next!==signature||awaitingList.size){signature=next;syncFriends(state.friends);requests.replaceChildren();blockList.replaceChildren();inviteView.replaceChildren();
   el('h3','好友申请',requests);if(!state.incoming.length)el('p','暂无新申请',requests);
   for(const user of state.incoming){const item=row(requests,user.name+' · '+user.publicId);button(item,'同意',async()=>{await client.post('respond',{peerId:user.publicId,accept:true});signature='';notice('已经成为好友');});button(item,'拒绝',async()=>{await client.post('respond',{peerId:user.publicId,accept:false});signature='';});}
   for(const user of state.outgoing){const item=row(requests,'等待 '+user.name+' · '+user.publicId+' 同意好友申请');
    button(item,'撤回申请',async()=>{await client.post('withdraw',{peerId:user.publicId});signature='';resetSearch();notice('已撤回申请');await refresh();});}


   for(const user of state.blocks){const item=row(blockList,user.name+' · '+user.publicId);button(item,'解除屏蔽',async()=>{await client.post('block',{peerId:user.publicId,block:false});signature='';});}
   el('h3','来访和参观',inviteView);for(const [id,at]of awaitingList)if(Date.now()-at>15000||state.invitations.some(x=>x.id===id))awaitingList.delete(id);
   if(!state.invitations.length)el('p',awaitingList.size?'邀请正在核对，稍后刷新。':'暂无有效邀请。好友发来邀请后，可在这里确认参观。',inviteView);
   for(const invitation of state.invitations){const item=row(inviteView,(invitation.direction==='sent'?'邀请 '+invitation.name+' 来我家':invitation.name+' 邀请我参观'));if(invitation.publicId)el('small',invitation.publicId,item);const active=['pending','accepted'].includes(invitation.state);
    el('small',(invitation.visiting?'正在参观':inviteState[invitation.state]||'邀请已结束')+(active?' · '+new Date(invitation.expiresAt).toLocaleTimeString('zh-CN')+' 到期':''),item);
    if(!active)continue;
    if(invitation.direction==='sent')button(item,'结束邀请',async()=>{await client.post('invitation',{id:invitation.id,action:'revoke'});signature='';notice('邀请已结束。好友将离开参观页。');});
    else{button(item,invitation.state==='accepted'?'再次参观':'接受并参观',async()=>{if(openingVisit||disposed)return;openingVisit=true;const serial=++visitGeneration;try{if(invitation.state==='pending')await client.post('invitation',{id:invitation.id,action:'accept'});if(disposed||serial!==visitGeneration)return;if(visit)await visit.close();onVisiting(true);close(true);visitAbort=new win.AbortController();const next=await openFriendVisit({client,id:invitation.id,doc,signal:visitAbort.signal,isActive:()=>!disposed&&serial===visitGeneration,onClose:message=>{visit=null;onVisiting(false);if(message&&!disposed){notice(message);showVisitNotice(message,false);}}});if(disposed||serial!==visitGeneration)await next.close();else visit=next;signature='';}catch(error){onVisiting(false);if(!disposed&&serial===visitGeneration)open('invites');throw error;}finally{openingVisit=false;}});if(invitation.state==='pending')button(item,'暂不参观',async()=>{await client.post('invitation',{id:invitation.id,action:'decline'});signature='';notice('已婉拒这次邀请');});}
   }
  }
  if(opened&&view==='chat'&&peerId){if(!state.friends.some(user=>user.publicId===peerId))forgetChat(peerId,{removed:true});else await loadMessages();}
  }catch(error){
   if(opened&&!doc.hidden&&cycle===visibilityCycle)notice(error.message);
  }finally{if(cycle===visibilityCycle)busy=false;}
 }
 let searchSerial=0;
 function resetSearch(){++searchSerial;searchResult.replaceChildren();searchButton.disabled=false;}
 search.addEventListener('input',resetSearch);
 searchForm.onsubmit=event=>{
  event.preventDefault();resetSearch();
  const selected=search.value.trim().toUpperCase(),serial=searchSerial;
  const valid=()=>!disposed&&opened&&serial===searchSerial&&selected===search.value.trim().toUpperCase();
  searchButton.disabled=true;
  void (async()=>{
   try{
    const {user}=await client.search(selected);
    if(!valid()||user?.publicId!==selected)return;
    const item=row(searchResult,user.name+' · '+user.publicId);
    if(user.self)el('p','这是你自己的账号',item);
    else if(user.relation==='pending'){
     if(user.direction==='incoming')button(item,'同意申请',async()=>{if(!valid())return;await client.post('respond',{peerId:selected,accept:true});resetSearch();signature='';await refresh();});
     else el('small','已申请，等待确认。可在下方查看与撤回。',item);
    }
    else if(user.relation==='accepted')button(item,'聊天',()=>{if(valid())return chat(user);});
    else{
     const add=button(item,'添加朋友',async()=>{
      if(!valid()||add.disabled)return;
      add.disabled=true;
      try{await client.post('request',{peerId:selected});if(valid())notice('申请已发送，等待对方同意。');signature='';}
      catch(error){if(valid()){add.disabled=false;notice(error.message);}}
     });
    }
   }catch(error){if(valid())notice(error.message||'未找到这位朋友。');}
   finally{if(valid())searchButton.disabled=false;}
  })();
 };
 form.onsubmit=event=>{
  event.preventDefault();
  if(sendingTo.has(peerId)||clearingFor.has(peerId)||chatChecking||chatLocked||!opened||view!=='chat'||deniedPeers.has(peerId)||!peerId)return;
  if(!/[^\s\p{Cf}\p{M}\u2800\u3164\uffa0]/u.test(text.value)){
   notice('请输入看得见的内容，不能只发空白。');text.focus();return;
  }
  if([...text.value].length>1000 || /[\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(text.value)){
   notice('请使用不超过 1000 个字符的普通文字或表情。');text.focus();return;
  }
  sendingTo.add(peerId);chatControls();
  const selected=peerId,serial=chatGeneration,content=text.value;
  let queue=pendingSends.get(selected);if(!queue){queue=new Map();pendingSends.set(selected,queue);}
  let pendingSend=queue.get(content);
  if(!pendingSend||pendingSend.text!==content){pendingSend={text:content,id:createRequestId(win.crypto)};queue.set(content,pendingSend);}
  const clientId=pendingSend.id;
  void action(async()=>{
   try{
    const requestedAt=win.performance.now();
    const result=await client.send(selected,content,clientId);
    // Switching away and back is fine. A cleared conversation is not.
    if(pendingSends.get(selected)?.get(content)?.id!==clientId)return;
    queue.delete(content);if(!queue.size)pendingSends.delete(selected);
    if(drafts.get(selected)===content)drafts.delete(selected);
    if(disposed||!opened||view!=='chat'||peerId!==selected||chatChecking||chatLocked||deniedPeers.has(selected))return;
    if(text.value===content)text.value='';
    const fresh=withExpiry(result.message,requestedAt);
    if(fresh&&!messageRows.some(message=>message.id===fresh.id))messageRows.push(fresh);
    if(messageRows.length>300){messageRows=messageRows.slice(-300);hasOlder=true;}paintMessages();notice('消息已发送');
   }catch(error){chatError(error,selected,serial);}
   finally{sendingTo.delete(selected);if(!disposed)chatControls();}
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
 function close(entering=false){if(entering!==true){++visitGeneration;visitAbort?.abort();}hideConversation();resetSearch();opened=false;panel.hidden=true;const back=returnFocus?.isConnected&&returnFocus.getClientRects().length?returnFocus:(doc.querySelector('[data-room-action="friends"]')||trigger);returnFocus=null;back.focus?.({preventScroll:true});}
 trigger.onclick=()=>opened?close():open();closeButton.onclick=close;friendTab.onclick=()=>tab('friends');chatTab.onclick=()=>{tab('chat');retryChat();};inviteTab.onclick=()=>tab('invites');
 const escape=event=>{
  if(event.defaultPrevented||!opened||typingCandidate(event))return;
  if(event.key==='Escape'){event.preventDefault();close();return;}
  if(event.key!=='Tab')return;
  const controls=[...panel.querySelectorAll('button,input,textarea,summary,select,[tabindex="0"]')].filter(x=>!x.disabled&&x.getClientRects().length&&!x.closest('[hidden]'));
  const first=controls[0]||closeButton,last=controls.at(-1)||closeButton;
  if(!panel.contains(doc.activeElement)||!controls.includes(doc.activeElement)||doc.activeElement===(event.shiftKey?first:last)){
   event.preventDefault();(event.shiftKey?last:first).focus();
  }
 };doc.addEventListener('keydown',escape);tab('friends');
 const ticker=createVisibleTicker({
  doc,interval:2500,onTick:()=>{expireMessages();void refresh();},
  onHidden(){
   // A parent or either friend may withdraw access while this window is away.
   // Drop rendered history now, and invalidate every in-flight history page.
   visibilityCycle++;busy=false;
   clearInvitationPrompt();
   signature='';inviteView.replaceChildren();
   if(opened&&view==='chat')hideConversation();
  },
  onVisible(){
   lastBackgroundPoll=-Infinity;
   if(opened&&view==='chat'&&!chatLocked)retryChat();
   void refresh();
  },
 });void refresh();
 return {open,close,dispose(){disposed=true;win.clearTimeout(scrollTimer);visitAbort?.abort();++visitGeneration;++chatGeneration;ticker.dispose();doc.removeEventListener('keydown',escape);void visit?.close();panel.remove();trigger.remove();inviteToast.remove();}};
}
