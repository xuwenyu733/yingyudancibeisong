import {renderFloorPlan} from './recovery-preview.mjs';
import {typingCandidate} from './dom.mjs';
export function createDesignPanel({doc=document,api}){
 const node=(tag,text,cls)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el;};
 const overlay=node('div',undefined,'design-overlay');overlay.hidden=true;
 const box=node('section',undefined,'design-box');box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-label','装修码分享与复制');overlay.append(box);
 const title=node('h2','装修码'),close=node('button','关闭');close.type='button';close.setAttribute('aria-label','关闭装修码');
 const header=node('header');header.append(title,close);box.append(header);
 const tabs=node('nav'),shareTab=node('button','分享我的装修'),importTab=node('button','输入装修码');tabs.append(shareTab,importTab);box.append(tabs);
 const share=node('div'),code=node('output','尚未生成','design-code'),publish=node('button','发布 / 更新装修码'),copy=node('button','复制装修码');copy.disabled=true;
 const link=node('input'),qr=node('img'),copyLink=node('button','复制分享链接');copyLink.type='button';copyLink.hidden=true;link.type='url';link.readOnly=true;link.hidden=true;link.className='design-share-link';link.setAttribute('aria-label','装修分享链接');qr.hidden=true;qr.width=192;qr.height=192;qr.alt='装修分享二维码';qr.className='design-share-qr';
 const scope=node('p'),revoke=node('button','撤回本层装修码');revoke.type='button';
 share.append(scope,node('p','仅当前好友持码可看和复制，有效期 7 天。将分享楼层名、摆设、手绘墙面与地板，不含头像、私人照片和积分。请先检查墙面没有姓名或联系方式。'),code,publish,copy,link,copyLink,qr,revoke);box.append(share);
 const imp=node('div'),label=node('label','输入四位装修码或粘贴分享链接'),input=node('input');input.type='text';input.inputMode='text';input.maxLength=512;input.autocomplete='off';input.setAttribute('aria-label','4位装修码');label.append(input);
 const search=node('button','查看装修'),preview=node('div',undefined,'design-preview'),apply=node('button','备份并复制摆设');apply.hidden=true;
 imp.append(label,search,preview,apply);box.append(imp);
 const status=node('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');box.append(status);doc.body.append(overlay);
 let sharing=null,active=false,busy=false,generation=0,selected=null,requestId=null,previousFocus=null,disposed=false;
 function setBusy(value){busy=value;for(const button of [shareTab,importTab,publish,revoke,search,close])button.disabled=value;input.disabled=value;apply.disabled=value||!selected?.quote?.canApply;copyLink.disabled=value||!link.value;copy.disabled=value||(!/^\d{4}$/.test(code.textContent)&&!link.value);box.setAttribute('aria-busy',String(value));}
 function message(error){status.textContent=error?.message||'连接暂时不可用，请稍后重试';}
 let receiptQuery=0;
 function displayCode(result){
  code.textContent=/^\d{4}$/.test(result.code)?result.code:'链接分享';
  link.value=result.shareUrl||'';link.hidden=copyLink.hidden=!link.value;
  qr.hidden=!/^data:image\/png;base64,/.test(result.qrImage||'');
  if(!qr.hidden)qr.src=result.qrImage;
  copy.hidden=!/^\d{4}$/.test(result.code);
  const at=new Date(result.expiresAt);
  status.textContent='「'+result.name+'」已发布，版本 '+result.revision+'。仅限当前好友，'+
    (Number.isFinite(at.getTime())?at.toLocaleString('zh-CN')+' 到期':'有效期 7 天')+'。';
 }
 async function readCurrent(){
  if(!sharing?.roomId||!api.currentDesign||share.hidden)return;
  const serial=++receiptQuery;
  code.textContent='正在查询…';publish.disabled=true;revoke.disabled=true;
  try{
   const result=await api.currentDesign(sharing.roomId);
   if(!active||disposed||serial!==receiptQuery)return;
   if(!result.ok)throw result;
   if(result.code)displayCode(result);else clearCode();
  }catch{
   if(active&&!disposed&&serial===receiptQuery){
    clearCode();code.textContent='暂时没查到';
    status.textContent='暂时无法核对已发的装修码，请重新打开此页。';
   }
  }finally{if(active&&serial===receiptQuery&&!disposed)setBusy(false);}
 }
 async function publishing(){
  if(busy)return;
  if(sharing?.roomId!==api.sharingInfo?.()?.roomId){status.textContent='楼层已变化，请重新打开装修码。';return;}
  ++receiptQuery;
  const serial=generation;setBusy(true);status.textContent='正在同步小屋并生成装修码…';
  try{
   const result=await api.publishDesign();
   if(serial!==generation||disposed)return;
   if(!result.ok)throw result;
   displayCode(result);
  }catch(error){if(serial===generation)message(error);}finally{if(serial===generation)setBusy(false);}
 }
 function clearCode(){code.textContent='尚未生成';link.value='';link.hidden=copyLink.hidden=true;copy.hidden=false;qr.hidden=true;qr.removeAttribute('src');}
 revoke.onclick=async()=>{
  if(busy||!sharing?.roomId||!doc.defaultView.confirm('撤回「'+sharing.roomName+'」装修码？旧码和链接将失效，好友已经复制的摆设会保留。'))return;
  ++receiptQuery;
  const serial=generation;setBusy(true);
  try{const result=await api.revokeDesign(sharing.roomId);if(!result.ok)throw result;
   if(serial!==generation||disposed)return;
   clearCode();status.textContent=result.revoked?'已撤回本层装修码。好友展厅的作品可在展厅单独撤下。':'这一层没有正在分享的装修码。';
  }catch(error){if(serial===generation)message(error);}finally{if(serial===generation)setBusy(false);}
 };
 function resetPreview(){selected=null;requestId=null;preview.replaceChildren();apply.hidden=true;}
 function mode(value){++receiptQuery;share.hidden=value!=='share';imp.hidden=value==='share';shareTab.setAttribute('aria-pressed',String(value==='share'));importTab.setAttribute('aria-pressed',String(value!=='share'));}
 function showPreview(design){
  const target=design.quote.snapshot||design.snapshot;
  if(!target?.scene)return;
  const original=api.localLayout?.(),panel=node('section',null,'design-layout-compare');
  panel.setAttribute('aria-label','原房间与目标布置对比');
  const current=node('button','我的布置'),next=node('button','好友布置'),view=node('div');
  current.type=next.type='button';current.disabled=!original?.scene;
  function draw(isCurrent){
   const plan=renderFloorPlan(doc,isCurrent?original:target);
   plan.setAttribute('width','100%');plan.setAttribute('height','170');
   view.replaceChildren(plan);
   current.setAttribute('aria-pressed',String(isCurrent));next.setAttribute('aria-pressed',String(!isCurrent));
  }
  current.onclick=()=>draw(true);next.onclick=()=>draw(false);
  panel.append(next,current,view,node('small','家具位置示意，预览不扣积分。'));
  preview.append(panel);draw(false);
 }
 async function lookup(){if(busy)return;resetPreview();let value=input.value.trim();if(/^https?:\/\//i.test(value)){try{value=new URL(value).searchParams.get('design')||'';}catch{value='';}}if(!/^(?:\d{4}|s[0-9a-f]{24})$/.test(value)){status.textContent='请输入4位装修码或粘贴分享链接';return;}const serial=generation;setBusy(true);status.textContent='正在查询装修并核对物品…';try{const result=await api.findDesign(value);if(serial!==generation||disposed)return;if(!result.ok)throw result;const quote=await api.previewDesign(result);if(!quote.ok)throw quote;
   selected={...result,quote};requestId='design-'+(doc.defaultView.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
   preview.append(node('h3',`${result.authorName} · ${result.name}`),node('p',`装修码 ${result.code} · 版本 ${result.revision}`));
   showPreview(selected);
   if(quote.missing.length||quote.upgrades.length){preview.append(node('p','缺少 '+quote.missing.length+' 件家具 · 需要 '+quote.upgrades.length+' 项扩建'));const list=node('ul');for(const item of [...quote.missing,...quote.upgrades])list.append(node('li',`${item.name}：${item.price} 积分`));preview.append(list);}else preview.append(node('p','所需物品均已拥有，无需购买。'));
   for(const item of quote.unavailable)preview.append(node('p',`${item.name}：${item.reason}`));
   preview.append(node('p',`合计 ${quote.total} 积分 · 当前余额 ${quote.balance} 积分${quote.canApply?' · 完成后剩 '+(quote.balance-quote.total)+' 积分':''}`),node('p','复制摆设不包含个人成就专属纹样。复制前会自动备份当前楼层装修。每层最多保留5个备份，空间满时需要先整理。取消不会扣积分。'));
   apply.textContent=quote.needsPurchase?`一键购买缺失物品并复制（${quote.total} 积分）`:'备份并复制摆设';apply.hidden=false;
   status.textContent=quote.unavailable.length?'存在尚未解锁的限定物品或成就，暂时无法复制。':!quote.canApply?'积分不足，完成学习获得积分后再来。':'请核对后确认复制。';
  }catch(error){if(serial===generation)message(error);}finally{if(serial===generation)setBusy(false);}}
 async function applying(){if(busy||!selected?.quote?.canApply)return;const serial=generation;setBusy(true);status.textContent='正在备份原装修并复制…';try{const result=await api.applyDesign(selected,{buyMissing:selected.quote.needsPurchase,requestId});if(serial!==generation||disposed)return;if(!result.ok){if(result.code==='DESIGN_CHANGED')resetPreview();throw result;}apply.hidden=true;selected=null;requestId=null;status.textContent=result.message||'装修已复制，原装修已备份。';}catch(error){if(serial===generation)message(error);}finally{if(serial===generation)setBusy(false);}}
 function closing(){if(busy)return;active=false;++generation;overlay.hidden=true;previousFocus?.focus?.();}
 close.onclick=closing;shareTab.onclick=()=>{mode('share');clearCode();status.textContent='';setBusy(false);void readCurrent();};importTab.onclick=()=>{mode('import');setBusy(false);status.textContent='';input.focus();};publish.onclick=publishing;search.onclick=lookup;apply.onclick=applying;
 input.oninput=()=>{resetPreview();status.textContent='';};input.onkeydown=event=>{if(event.key==='Enter'&&!typingCandidate(event)&&!event.repeat){event.preventDefault();void lookup();}};
 copy.onclick=async()=>{try{await doc.defaultView.navigator.clipboard.writeText(/^\d{4}$/.test(code.textContent)?code.textContent:link.value);status.textContent='已复制';}catch{status.textContent='可长按分享链接或手动复制四位装修码。';}};
 link.onclick=()=>link.select();copyLink.onclick=async()=>{try{await doc.defaultView.navigator.clipboard.writeText(link.value);status.textContent='分享链接已复制';}catch{link.focus();link.select();status.textContent='链接已选中，可以手动复制。';}};
 const keydown=event=>{if(!active||typingCandidate(event))return;if(event.key==='Escape'){event.preventDefault();closing();}if(event.key==='Tab'){const all=[...box.querySelectorAll('button,input')].filter(el=>!el.disabled&&!el.hidden&&!el.closest('[hidden]'));if(!all.length)return;const first=all[0],last=all.at(-1);if(event.shiftKey&&doc.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&doc.activeElement===last){event.preventDefault();first.focus();}}};doc.addEventListener('keydown',keydown);
 return {open(value='share'){if(disposed||busy)return;++generation;previousFocus=doc.activeElement;active=true;overlay.hidden=false;mode(value);sharing=api.sharingInfo?.();scope.textContent=sharing?'分享预览 · '+sharing.alias+' · '+sharing.roomName:'分享前请检查这层楼的内容';revoke.hidden=!sharing?.roomId;clearCode();input.value='';status.textContent='';resetPreview();setBusy(false);void readCurrent();(value==='share'?(publish.disabled?close:publish):input).focus();},close:closing,dispose(){disposed=true;++generation;doc.removeEventListener('keydown',keydown);overlay.remove();}};
}
