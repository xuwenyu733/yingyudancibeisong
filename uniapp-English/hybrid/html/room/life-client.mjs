import {createRequestId} from './request-id.mjs';
/** Server-owned progress. A reward snapshot is adopted only over a clean, matching local revision. */
export function createLifeClient({fetcher,getRoom,getTransport,monotonicNow=()=>globalThis.performance.now()}={}){
 let data=null,pending=null,busy=false,serverClock=null;
 async function readState(album=false,receipt){
  const query=new URLSearchParams();
  if(album)query.set('album','1');
  if(receipt)query.set('receipt',receipt);
  const value=await request('state'+(query.toString()?'?'+query:''));if(!Number.isSafeInteger(value.serverNow)||value.serverNow<=0)throw new Error('生活进度的时间尚未同步，请重新连接');serverClock={epoch:value.serverNow,received:monotonicNow()};data=value;return value;}
 async function request(path,body){const r=await fetcher('/api/v1/life/'+path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});const value=await r.json();if(!r.ok||!value.ok)throw Object.assign(new Error(value.message||'小屋生活暂时未连接'),{code:value.code,status:r.status});return value;}
 async function clean({album=false,allowRoomConflict=album}={}){
  const room=getRoom(),transport=getTransport();
  if(!room?.api?.getState().ready||!transport)throw Object.assign(new Error('等待房间准备好后再打开生活面板'),{code:'LIFE_ROOM_NOT_READY'});
  if(room.api.getState().decoration||room.api.getFurnitureTrial?.()||room.api.hasUnsavedDrawing?.()||room.view?.root?.dataset?.roomDrawingDirty==='true')throw Object.assign(new Error('请先完成装修和保存手绘，再进行生活操作'),{code:'LIFE_DECORATION_ACTIVE'});
  const result=await transport.flush();
  if(result.ok)return {room,transport,baseRevision:transport.revision};
  const localFull=result.code==='SYNC_LOCAL_WRITE_FAILED';
  if(!(allowRoomConflict&&result.code==='SYNC_CONFLICT')&&!(album&&localFull)){
   const message=localFull?'本机暂时无法写入同步记录。装修存档已保留，请释放空间后重试'
     :result.code==='SYNC_OFFLINE'?'房间暂时无法同步，本机装修仍然保留，请连接后重试'
     :result.message||'先等待装修同步完成，避免覆盖你刚才的布置';
   throw Object.assign(new Error(message),{code:result.code});
  }
  // The private album uses the authorized server revision without adopting or uploading room data.
  const current=await readState(album);
  if(!Number.isSafeInteger(current.homeRevision)||current.homeRevision<0||!current.activeRoomId)throw new Error('数据库里的小屋存档还未准备好');
  return {room,transport,baseRevision:current.homeRevision,state:current};
 }
 function albumRoomCurrent(room,transport,roomId){
  return getRoom()?.api===room.api&&getTransport()===transport&&room.api.getEstate().estate.activeRoomId===roomId;
 }
 async function receiptFor(room,baseRevision){
  // Phone clocks may be wrong, or jump after waking. Use a recent server clock.
  const now=monotonicNow();
  if(!serverClock||now-serverClock.received>60000||now<serverClock.received)await readState();
  const issuedAt=Math.floor(serverClock.epoch+monotonicNow()-serverClock.received);
  return {requestId:issuedAt.toString(36)+'_'+createRequestId(),issuedAt,roomId:room.api.getEstate().estate.activeRoomId,baseRevision};
 }
 async function savePhoto(action,draft){
  const draftNotice=draft.hasLocalCopy?.()===false
    ?'照片还在本页，离开前可以先下载。'
    :'明信片草稿已保存在本机。';
  let context;
  try{context=await clean({album:true});}
  catch(error){
   const reason=['LIFE_ROOM_NOT_READY','LIFE_DECORATION_ACTIVE'].includes(error.code)?error.message+'。':'暂时无法读取相册，可以再试一次。';
   throw new Error(reason+draftNotice);
  }
  const {room,transport,baseRevision,state}=context;
  if(!albumRoomCurrent(room,transport,draft.roomId)||!draft.receipt&&state&&state.activeRoomId!==draft.roomId)throw new Error('请返回拍摄这张明信片的楼层。'+draftNotice);
  const receipt=draft.receipt??await receiptFor(room,baseRevision);
  if(receipt.roomId!==draft.roomId||!albumRoomCurrent(room,transport,draft.roomId))throw new Error('请返回拍摄这张明信片的楼层。'+draftNotice);
  if(!draft.rememberReceipt(receipt))throw new Error('照片草稿在其他页面发生变化。请先下载这张明信片，再重试。');
  try{const result=await request('action',{...receipt,action});data=result;return result;}
  catch(error){

   if(error.code==='LIFE_PHOTO_ALBUM_FULL'||(error.status===400&&error.message.startsWith('相册最多保存8张作品'))){
    draft.rememberReceipt(null);
    try{error.recoveredState=await readState(true);}catch{}
    const count=error.recoveredState?.photos?.length;
    error.message=count!==undefined&&count<8
      ?'刚才没有存入相册。'+draftNotice+'现在可以再试一次。'
      :'相册已满（8/8）。'+draftNotice+'可以先下载，或整理相册后再保存。';
   }else if(error.code==='REQUEST_EXPIRED'||error.code==='LIFE_HOME_CONFLICT'){
    draft.rememberReceipt(null);serverClock=null;
    try{error.recoveredState=await readState(true);}catch{}
    error.message=draftNotice+'请确认楼层后，再点一次保存到相册。';
   }else if(!error.status)error.message='暂时无法连接相册。'+draftNotice+'可以重试保存。';
   throw error;
  }
 }
 return {
  get data(){return data;},
  async refresh({album=false}={}){const current=await clean({album,allowRoomConflict:true});return current.state||readState(album);},
  gallery:options=>request('gallery?'+new URLSearchParams({page:String(options?.page||0),...(options?.cursor?{cursor:options.cursor}:{}),favorites:options?.favorites?'1':'0'})),
  async act(action,{photoDraft}={}){
   if(busy)throw new Error('上一项操作还在保存，请稍等');busy=true;
   try{
    if(photoDraft&&action.type==='photo-save')return await savePhoto(action,photoDraft);
    const fingerprint=JSON.stringify(action);
    if(pending&&pending.fingerprint!==fingerprint&&['publish','photo-delete','post-delete','reaction','favorite'].includes(pending.action.type)){
     // A different intent is not permission to repeat a public or destructive
     // action. The read-only lookup has no authority to publish a new post.
     const uncertain=pending;pending=null;
     const check=await readState(false,uncertain.id);
     if(check.recorded===true&&uncertain.action.type==='photo-delete'&&action.type==='publish'&&action.photoId===uncertain.action.id){
      throw Object.assign(new Error('这张照片已经删除，请重新选择作品。'),{recoveredState:await readState(true)});
     }
    }
    const recovering=!!pending&&pending.fingerprint!==fingerprint;
    const album=!recovering&&['photo-save','photo-delete'].includes(action.type);
    const {room,transport,baseRevision,state}=await clean({album});
    if(!pending){
     const {requestId,...receipt}=await receiptFor(room,baseRevision);
     if(album&&(!albumRoomCurrent(room,transport,receipt.roomId)||state&&state.activeRoomId!==receipt.roomId))throw new Error('数据库里的楼层已切换，请回到当前小屋再操作相册');
     pending={...receipt,fingerprint,id:requestId,action:JSON.parse(fingerprint)};
    }
    let result;
    // Resolve an uncertain old receipt before a different action; never change its floor or payload.
    try{result=await request('action',{requestId:pending.id,issuedAt:pending.issuedAt,baseRevision:pending.baseRevision,roomId:pending.roomId,action:pending.action});}
    catch(error){
     if(error.code==='REQUEST_EXPIRED'){
      const privatePhoto=['photo-save','photo-delete'].includes(pending.action.type);
      pending=null;serverClock=null;
      // Never silently resend an expired spending request: show fresh state for reconfirmation.
      try{error.recoveredState=await readState(privatePhoto||action.type==='publish');error.message=privatePhoto?'已重新连接相册，请检查作品后再点一次':'已同步最新种植和材料状态，请检查后再点一次；本次没有重复消耗材料';}catch{error.message=privatePhoto?'暂时无法确认相册操作，请重新打开相册':'操作时间需要重新同步，请重新打开生活面板后再确认';}
     }else if(error.status>=400&&error.status<500){pending=null;}
     throw error;
    }
    data=result;
    const olderReceipt=result.replayed&&result.homeChanged&&result.home?.revision<baseRevision;
    if(result.homeChanged&&!olderReceipt){transport.acceptRemote(result.home,baseRevision);const refreshed=await room.api.reloadFromStorage();if(!refreshed.ok)throw new Error(refreshed.message||'奖励已保存，请重新打开小屋显示');room.api.setPresentationPaused(true);}
    pending=null;
    if(recovering||olderReceipt){const current=await readState();throw Object.assign(new Error('上一项操作已确认，材料状态已更新，请查看后再选择下一项'),{recoveredState:current});}
    return result;
   }finally{busy=false;}
  },
 };
}
