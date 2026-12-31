import {validateRoomSnapshot} from './room-world.mjs';
import {furnitureProduct,BUILTIN_STORAGE,ROOM_TIERS} from './economy.mjs';
import {giftProduct} from './gift-catalog.mjs';
import {itemBaseSku,nextItemKey} from './inventory-key.mjs';
const builtin=new Set(BUILTIN_STORAGE.map(item=>item.id));
// Only visible decoration is public. Never share profiles, photos, wallets or extra storage.
export function createPublishedDesign(input){
 const saved=validateRoomSnapshot(input),level=saved.scene.roomLevel,stored=saved.scene.stored.filter(id=>builtin.has(id));
 let layout=saved.scene.layout;
 if(layout){
  const furniture={},definitions={};
  for(const [id,item] of Object.entries(layout.furniture)){
   if(saved.scene.stored.includes(id.startsWith('shop-')?id.slice(5):id))continue;
   furniture[id]={position:item.position,rotation:item.rotation,scale:item.scale};
   const def=layout.definitions?.[id];if(def)definitions[id]={boxes:def.boxes.map(box=>({center:box.center,size:box.size})),...Object.fromEntries(['blocksNavigation','blocksPlacement','draggable'].filter(key=>Object.hasOwn(def,key)).map(key=>[key,def[key]]))};
  }
  layout={version:3,furniture,definitions,lampSupport:Object.hasOwn(furniture,layout.lampSupport)?layout.lampSupport:null};
 }
 const visible=new Set(layout?Object.keys(layout.furniture):[...builtin].filter(id=>!stored.includes(id)));
 const furnitureStyles=Object.fromEntries(Object.entries(saved.companion.furnitureStyles).filter(([id])=>visible.has(id)).map(([id,style])=>[id,Object.fromEntries(Object.entries(style).filter(([key])=>!['achievementSkin','skinId'].includes(key)))]));
 return validateRoomSnapshot({name:saved.name,template:saved.template,scene:{roomLevel:level,layout,layouts:layout?{[level]:layout}:{},stored,appearance:saved.scene.appearance},companion:{furnitureStyles,theme:saved.companion.theme,roomArt:saved.companion.roomArt||'original',photos:[],wallDrawing:saved.companion.wallDrawing},extras:{}});
}
// All UI and service callers must opt in at publication time. Copying a
// published design still preserves the scope explicitly chosen by the author.
export function designForPublication(input,{includeRoomName=false,includeDrawings=false}={}){
 const snapshot=createPublishedDesign(input);
 if(includeRoomName!==true)snapshot.name='小屋布置';
 if(includeDrawings!==true){
   snapshot.companion.wallDrawing=null;
   for(const style of Object.values(snapshot.companion.furnitureStyles))delete style.drawing;
 }
 return snapshot;
}
export function designFingerprint(snapshot){return JSON.stringify(createPublishedDesign(snapshot));}
// A public copy number describes an instance in the author's house. Reserve
// matching free pieces first, then reuse equivalents. Only genuinely missing
// pieces get local purchase IDs. Never borrow a piece in use on another floor.
function matchInstances(snapshot,owned,occupied,unavailable){
 const layout=snapshot.scene.layout;
 if(!layout)return;
 const requested=Object.keys(layout.furniture).filter(id=>id.startsWith('shop-')).map(id=>id.slice(5));
 const reserved=new Set(),mapping=new Map(),held=new Set(owned);
 const assign=(from,to)=>{
   mapping.set('shop-'+from,'shop-'+to);reserved.add(to);held.add(to);
 };
 for(const sku of requested)if(held.has(sku)&&!occupied.has(sku))assign(sku,sku);
 for(const sku of requested){
   if(mapping.has('shop-'+sku))continue;
   const base=itemBaseSku(sku);
   const candidates=owned.filter(item=>itemBaseSku(item)===base&&!reserved.has(item));
   const spare=candidates.find(item=>!occupied.has(item));
   if(spare){assign(sku,spare);continue;}
   const elsewhere=candidates.find(item=>occupied.has(item));
   if(elsewhere){
     unavailable.push({sku:elsewhere,name:furnitureProduct(elsewhere)?.name||'限定摆件',
       reason:'这件家具正在另一层使用，请先收回仓库或另备同款再复制。'});
     assign(sku,elsewhere);continue;
   }
   const local=giftProduct(sku)?sku:nextItemKey(base,[...held]);
   if(!local)throw new Error('需要的同款件数超过了可用数量，请选择其他装修。');
   assign(sku,local);
 }
 const rename=k=>mapping.get(k)||k;
 const mapped=items=>Object.fromEntries(Object.entries(items||{}).map(([id,value])=>[rename(id),value]));
 layout.furniture=mapped(layout.furniture);
 layout.definitions=mapped(layout.definitions);
 layout.lampSupport=rename(layout.lampSupport);
 snapshot.scene.layouts={[snapshot.scene.roomLevel]:layout};
 snapshot.companion.furnitureStyles=mapped(snapshot.companion.furnitureStyles);
}
export function quoteDesign(input,{owned=[],maxRoomLevel=0,balance=0,rewards=[],badges=[],occupied=[]}={}){
 const snapshot=createPublishedDesign(input),required=new Set(),unavailable=[],missing=[],upgrades=[];
 matchInstances(snapshot,owned,new Set(occupied),unavailable);
 for(const id of Object.keys(snapshot.scene.layout?.furniture||{}))if(id.startsWith('shop-'))required.add(id.slice(5));
 if(snapshot.scene.appearance.flooring)required.add(snapshot.scene.appearance.flooring);
 for(const sku of required){
  const product=furnitureProduct(sku),gift=giftProduct(sku);
  if(gift){const reward=rewards.find(item=>item.id===gift.rewardId&&item.kind===gift.giftKind);if(!owned.includes(sku)||!reward||(reward.expiresAt&&Date.parse(reward.expiresAt)<=Date.now()))unavailable.push({sku,name:gift.name||sku,reason:'这是限定礼物，需要先自行解锁且仍在有效期内'});}
  else if(!owned.includes(sku))missing.push({sku,name:product.name,price:product.price});
 }
 for(const [id,style]of Object.entries(snapshot.companion.furnitureStyles))if(style.achievementSkin&&(!style.skinId||!badges.includes(style.skinId)))unavailable.push({sku:id,name:'成就专属装扮',reason:'需要先点亮主人使用的对应成就'});
 for(let level=maxRoomLevel+1;level<=snapshot.scene.roomLevel;level++){const tier=ROOM_TIERS[level];upgrades.push({level,name:tier.name,price:tier.price});}
 const total=[...missing,...upgrades].reduce((sum,item)=>sum+item.price,0);
 return {snapshot,missing,upgrades,total,balance,unavailable,canApply:unavailable.length===0&&balance>=total,needsPurchase:total>0,fingerprint:JSON.stringify({snapshot,missing,upgrades,unavailable})};
}
