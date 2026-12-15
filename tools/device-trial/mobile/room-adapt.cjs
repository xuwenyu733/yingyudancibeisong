const fs=require('node:fs');const {local}=require('../base.cjs');
const phone=local("assets/room/"),dir=local("assets/assets/");
const change=(f,fx)=>{const src=fs.readFileSync(f,'utf-8');const t=fx(src);if(t!==src)fs.writeFileSync(f,t)};
for(const f of fs.readdirSync(dir))if(/\.(css|js)$/.test(f)) change(dir+f,s=>s.replaceAll('https://cdn.dcloud.net.cn/img/shadow-grey.png','data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='));
change(phone+'room.js',s=>s.includes('receiveCraftedReward(')?s:s.replace('getState,getShop,getCompanion,resetView',`getState,getShop,getCompanion,receiveCraftedReward(result){
  for(const sku of result.grants){
    const credit=economy.grantFurniture(sku,'crafted:'+sku);
    if(!credit.ok)throw Error(credit.message||'家具未保存');
  }
  if(result.gifts.length||result.outfitHat){
    const value=companionStore.getState();delete value.valid;delete value.error;
    for(const g of result.gifts)if(!value.rewards.some(x=>x.id===g.id))value.rewards.push(g);
    if(result.outfitHat)value.outfit.hat=result.outfitHat;
    const replaced=companionStore.replace(value);if(!replaced.ok)throw Error(replaced.message);
    syncCompanion();syncGiftInventory();
  }
  decoration?.refresh();updateStatus();schedule();
},resetView`));
change(phone+'room-navigation.js',s=>s.replace("if(typeof api.openDesignPanel==='function'){","if(false){"));
change(phone+'estate-house.js',s=>s.replace("if(actions){const row=doc.createElement('div');row.className='design-open-buttons';","if(actions&&designService){const row=doc.createElement('div');row.className='design-open-buttons';"));
change(phone+'life-ui.js',s=>s.replace("const theme=select(toolbar,'发布主题',C.themes.map(x=>[x.id,x.name]),'original');","")
 .replace(/button\(row,'发布展厅',.*?;button\(row,'下载',/,"button(row,'下载',")
 .replace("已发布的展厅作品不会一起删除。","")
 .replace("相册作品默认只有自己可查看。","相册仅保存在这台设备上。")
 .replace("['gallery','好友展厅'],","").replace("['photo','memories','gallery']","['photo','memories']")
 .replace("button(toolbar,'邀请朋友参观',()=>{close();onInvite?.();});","")
 .replace("async function download(image,name){try{const result=",`async function download(image,name){try{if(typeof window.DevicePhotos?.save==='function'){const ok=window.DevicePhotos.save(image);say(ok?'请在系统窗口中选择保存位置。':'这张相片暂时不能导出。',!ok);return;}const result=`));
for(const file of ['on-device.js','profile-storage.mjs'])fs.copyFileSync(local('mobile/'+file),phone+file);
