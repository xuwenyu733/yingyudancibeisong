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
export async function exportLifePhoto({image,title='我的小屋作品',doc=document,draft=false}={}){
 const win=doc.defaultView,plus=win.plus;
 if(plus?.nativeObj?.Bitmap&&plus?.gallery?.save){
  const id='room-photo-'+createRequestId(win.crypto),bitmap=new plus.nativeObj.Bitmap(id);let temporary;
  try{await new Promise((resolve,reject)=>bitmap.loadBase64Data(image,resolve,reject));const saved=await new Promise((resolve,reject)=>bitmap.save('_doc/'+id+'.jpg',{overwrite:false,format:'jpg',quality:90},resolve,reject));temporary=saved.target;await new Promise((resolve,reject)=>plus.gallery.save(saved.target,resolve,reject));return {ok:true,message:'作品已保存到手机相册'};}
  catch{throw new Error(draft?'手机相册保存未完成，草稿仍在本页，请重试或先保存到小屋相册。':'手机相册保存未完成，请检查相册权限后重试。');}
  finally{
   bitmap.clear();
   if(temporary&&temporary.endsWith('/'+id+'.jpg'))plus.io?.resolveLocalFileSystemURL?.(temporary,file=>file.remove(()=>{},()=>{}),()=>{});
  }
 }
 const link=doc.createElement('a');link.href=image;link.download=title.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'').slice(0,40)+'.jpg';doc.body.append(link);link.click();link.remove();return {ok:true,message:'已开始下载作品；若浏览器显示图片，可长按或右键保存'};
}
