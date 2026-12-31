import {createRequestId} from './request-id.mjs';
import {ROOM_LESSON_STEPS} from './room-language-lesson.mjs';

export const LIFE_PHOTO_PHRASES=Object.freeze([
 Object.freeze({id:'water',english:ROOM_LESSON_STEPS.water.text,chinese:'给植物浇水。'}),
 Object.freeze({id:'share',english:ROOM_LESSON_STEPS.share.text,chinese:'和你的伙伴分享草莓。'}),
 Object.freeze({id:'record',english:ROOM_LESSON_STEPS.record.text,chinese:'把结果记在笔记本里。'}),
]);
export const lifePhotoPhrase=id=>LIFE_PHOTO_PHRASES.find(phrase=>phrase.id===id);

export async function drawLifePhoto(canvas,{image,title='',caption='',phraseId='',frame='cream',sticker='⭐',zoom=1}={}){
 const win=canvas.ownerDocument.defaultView,picture=new win.Image();await new Promise((resolve,reject)=>{picture.onload=resolve;picture.onerror=()=>reject(new Error('照片无法打开，请重新拍摄'));picture.src=image;});
 canvas.width=960;canvas.height=600;const c=canvas.getContext('2d'),colors={cream:['#faf3df','#756248'],forest:['#e6efdc','#506c42'],stars:['#e6e7f3','#5b5c8c'],candy:['#fae3e8','#985b73']},palette=colors[frame]||colors.cream;
 c.fillStyle=palette[0];c.fillRect(0,0,960,600);c.save();c.beginPath();c.rect(24,24,912,480);c.clip();
 const scale=Math.max(912/picture.width,480/picture.height)*Math.max(1,Math.min(1.5,Number(zoom)||1)),w=picture.width*scale,h=picture.height*scale;c.drawImage(picture,24+(912-w)/2,24+(480-h)/2,w,h);c.restore();
 const phrase=lifePhotoPhrase(phraseId);
 c.fillStyle=palette[1];c.textAlign='left';c.font='bold 27px system-ui';c.fillText([...title].slice(0,26).join(''),30,phrase?536:544,850);
 c.font='19px system-ui';
 if(phrase){c.fillText(phrase.english,30,562,850);c.fillText(phrase.chinese,30,587,850);}
 else c.fillText([...caption].slice(0,40).join(''),30,577,850);
 if(sticker){c.font='56px system-ui';c.textAlign='right';c.fillText(sticker,920,83);}return canvas;
}
export function photoJpeg(canvas){let quality=.78,image=canvas.toDataURL('image/jpeg',quality);while(image.length>175000&&quality>.30){quality-=.10;image=canvas.toDataURL('image/jpeg',quality);}if(image.length>180000)throw new Error('这张照片太大，试试降低缩放或重新拍摄');return image;}
const pendingPrefix='wq-gallery-transfer:';
const tempId=/^room-photo-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const inProgress=new Set();

function marker(win,id,add){
 try{
   if(add)win.localStorage.setItem(pendingPrefix+id,String(Date.now()));
   else win.localStorage.removeItem(pendingPrefix+id);
 }catch{ /* Saving and removing the private copy still work without Web Storage. */ }
}
function removeTemporary(win,id){
 const io=win.plus?.io;
 if(!tempId.test(id)||!io?.resolveLocalFileSystemURL)return Promise.resolve(false);
 return new Promise(resolve=>{
   let done=false;
   const complete=ok=>{
     if(done)return;
     done=true;
     clearTimeout(timer);
     if(ok)marker(win,id,false);
     resolve(ok);
   };
   const timer=setTimeout(()=>complete(false),1800);
   const missing=e=>complete(e?.name==='NotFoundError' ||
     (e?.code!==undefined && e.code===io.FileError?.NOT_FOUND_ERR));
   try {
     // Only ever resolve our own private relative path. The gallery callback
     // can point at the user's saved photo and is never a removal target.
     io.resolveLocalFileSystemURL('_doc/'+id+'.jpg',file=>{
       if(file?.name && file.name!==id+'.jpg')return complete(false);
       try{file.remove(()=>complete(true),missing)}catch{complete(false)}
     },missing);
   }catch{complete(false)}
 });
}

// A terminated app may have left a private copy between bitmap creation and
// the OS callback. The marker contains only the generated ID and timestamp.
export async function recoverPhotoTransfers(win,now=Date.now()){
 if(!win?.plus?.io)return 0;
 const stale=[];
 try{
   const storage=win.localStorage;
   for(let i=0;i<storage.length;i++){
     const key=storage.key(i);
     if(!key?.startsWith(pendingPrefix))continue;
     const id=key.slice(pendingPrefix.length),at=Number(storage.getItem(key));
     if(tempId.test(id)&&!inProgress.has(id)&&at>0&&now-at>=90000)stale.push(id);
   }
 }catch{return 0}
 let removed=0;
 for(const id of stale.slice(0,16))if(await removeTemporary(win,id))removed++;
 return removed;
}

function failureMessage(reason,draft){
 const text=String(reason?.errMsg||reason?.message||reason||'');
 const hint=/space|quota|(?:device|storage|disk) full|ENOSPC|空间|磁盘/i.test(text)?'手机空间不足，请清理空间后再试。':
   /permission|denied|authorize|权限|拒绝/i.test(text)?'未获得相册权限，请在系统设置中允许保存。':
   '手机相册保存未完成，请稍后重试。';
 return hint+(draft?'草稿仍在本页，也可以先保存到小屋相册。':'');
}
export async function exportLifePhoto({image,doc=document,draft=false}={}){
 const win=doc.defaultView,plus=win.plus;
 const cancelled={ok:false,cancelled:true,message:draft?'已取消，草稿仍在本页。':'已取消，原作品仍保留。'};
 if(typeof win.DevicePhotos?.save==='function' &&
     ['https://appassets.androidplatform.net','http://127.0.0.1:39862'].includes(win.location?.origin)){
   let result;
   try {result=await win.DevicePhotos.save(image)}catch(error){throw Error(failureMessage(error,draft))}
   if(result==='cancel')return cancelled;
   if(result==='saved')return {ok:true,message:'系统已完成本次导出。'};
   if(result===true)return {ok:true,message:'请在系统窗口中选择保存位置。'};
   throw Error(failureMessage(null,draft));
 }
 if(plus?.nativeObj?.Bitmap&&plus?.gallery?.save){
   const id='room-photo-'+createRequestId(win.crypto);
   let bitmap,attempted=false;
   inProgress.add(id);
   try{
     bitmap=new plus.nativeObj.Bitmap(id);
     await new Promise((resolve,reject)=>bitmap.loadBase64Data(image,resolve,reject));
     marker(win,id,true);attempted=true;
     const saved=await new Promise((resolve,reject)=>bitmap.save('_doc/'+id+'.jpg',{overwrite:false,format:'jpg',quality:90},resolve,reject));
     await new Promise((resolve,reject)=>plus.gallery.save(saved.target,resolve,reject));
     return {ok:true,message:'作品已保存到手机相册'};
   }catch(error){
     if(/cancel|取消/i.test(String(error?.message||error?.errMsg||error||'')))return cancelled;
     throw new Error(failureMessage(error,draft));
   }finally{
     try{bitmap?.clear()}catch{/* A bitmap disposal error cannot change the system receipt. */}
     if(attempted)await removeTemporary(win,id);
     inProgress.delete(id);
   }
 }
 // Keep free-form captions and children's names out of the download history.
 const link=doc.createElement('a');
 link.href=image;
 link.download='WordQuest-postcard-'+new Date().toISOString().replace(/\D/g,'').slice(0,17)+'.jpg';
 try{doc.body.append(link);link.click();}
 finally{link.remove();}
 return {ok:true,message:'已开始下载作品。若浏览器显示图片，可长按或右键保存。'};
}
