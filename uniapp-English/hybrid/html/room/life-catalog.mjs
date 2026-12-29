export const LIFE_CATALOG=Object.freeze({
 materials:{wood:'木板',cloth:'布料',pigment:'颜料',crystal:'星砂',flour:'面粉',water:'清水',carrot:'胡萝卜',berry:'草莓',mint:'薄荷',cookies:'胡萝卜饼干',juice:'草莓果汁',tea:'薄荷茶'},
 market:[{id:'seed-carrot',name:'胡萝卜种子',price:1},{id:'seed-berry',name:'草莓种子',price:1},{id:'seed-mint',name:'薄荷种子',price:1},{id:'wood',name:'木板',price:2},{id:'cloth',name:'布料',price:2},{id:'pigment',name:'颜料',price:2},{id:'crystal',name:'星砂',price:3},{id:'flour',name:'面粉',price:1},{id:'water',name:'清水',price:1}],
 crops:[{id:'carrot',name:'胡萝卜',emoji:'🥕',growMs:60_000},{id:'berry',name:'草莓',emoji:'🍓',growMs:90_000},{id:'mint',name:'薄荷',emoji:'🌿',growMs:120_000}],
 recipes:[{id:'cookies',name:'胡萝卜饼干',emoji:'🍪',cost:{carrot:2,flour:1}},{id:'juice',name:'草莓果汁',emoji:'🥤',cost:{berry:2,water:1}},{id:'tea',name:'薄荷茶',emoji:'🍵',cost:{mint:2,water:1}}],
 blueprints:[
  {id:'clover-planter',name:'四叶草盆栽',cost:{wood:2,pigment:1}},
  {id:'cloud-table',name:'云朵小桌',cost:{wood:3,cloth:1}},
  {id:'reading-shelf',name:'阅读书架',cost:{wood:4,pigment:1}},
  {id:'star-lamp',chapter:1,name:'星星夜灯',cost:{wood:2,crystal:1}},
  {id:'moon-ornament',chapter:1,name:'月亮摆件',cost:{wood:2,crystal:1}},
  {id:'rocket-toy',chapter:1,name:'小火箭摆件',cost:{wood:3,pigment:1}},
  {id:'candy-tree',chapter:2,name:'糖果小树',cost:{wood:2,pigment:1}},
  {id:'rainbow-arch',chapter:2,name:'彩虹小拱门',cost:{wood:3,cloth:1,pigment:1}},
  {id:'mushroom-stool',chapter:2,name:'蘑菇小板凳',cost:{wood:2,cloth:1}},
 ],
 quests:[
  {id:'welcome',name:'邻居的阅读角',npc:'📚 小鹿',text:'让桌子、灯和植物一起陪伴阅读。',requires:['table','lamp','floor-pot'],reward:{stars:4,wood:3,cloth:2},gift:'阅读角纪念星星'},
  {id:'forest',name:'森林书房',npc:'🌿 小松鼠',text:'在这一层摆上四叶草盆栽和阅读书架。',requires:['clover-planter','reading-shelf'],reward:{stars:5,wood:4,crystal:1},gift:'森林小花纪念摆件'},
  {id:'stars',name:'星光晚安屋',npc:'🌙 月亮兔',text:'把星星夜灯和月亮摆件放进这一层。',requires:['star-lamp','moon-ornament'],reward:{stars:5,cloth:3,pigment:2},gift:'星光纪念灯笼'},
  {id:'sweet',name:'彩虹茶会',npc:'🍭 糖糖',text:'让糖果小树和彩虹拱门成为房间的一部分。',requires:['candy-tree','rainbow-arch'],reward:{stars:6,wood:4,crystal:2},gift:'彩虹茶会小花'},
  {id:'drawing',name:'墙上的小故事',npc:'🎨 画画熊',text:'在这一层保存一幅有笔画的涂鸦墙作品。',drawing:true,reward:{stars:4,pigment:3,cloth:2},gift:'原创画家纪念星星'},
 ],
 sets:[
  {id:'forest',name:'森林阅读屋',items:['clover-planter','reading-shelf','cloud-table'],gift:'森林阅读屋收藏奖杯',kind:'flower'},
  {id:'stars',name:'星空探险屋',items:['star-lamp','moon-ornament','rocket-toy'],gift:'星空探险收藏奖杯',kind:'star'},
  {id:'sweet',name:'甜甜童话屋',items:['candy-tree','rainbow-arch','mushroom-stool'],gift:'甜甜童话收藏奖杯',kind:'lantern'},
 ],
 jobs:[{id:'designer',name:'小设计师',emoji:'🎨',skill:'完成装修委托、制作家具和集齐套装'},
  {id:'gardener',name:'小园艺师',emoji:'🌻',skill:'种植、浇水和收获作物'},
  {id:'chef',name:'小厨师',emoji:'👩‍🍳',skill:'制作料理和完成邻居订单'}],
 careerTasks:[{id:'designer-craft',job:'designer',name:'亲手制作一件家具',stat:'crafted',need:1,xp:2},{id:'designer-set',job:'designer',name:'集齐一套主题家具',stat:'sets',need:1,xp:5},
  {id:'gardener-harvest',job:'gardener',name:'收获三份作物',stat:'harvested',need:3,xp:3},{id:'gardener-water',job:'gardener',name:'为三块作物浇水',stat:'watered',need:3,xp:5},
  {id:'chef-cook',job:'chef',name:'做好两份料理',stat:'cooked',need:2,xp:4},{id:'chef-order',job:'chef',name:'完成三份邻居订单',stat:'delivered',need:3,xp:8}],
 chapters:[
  {id:'new-neighbor',name:'新邻居搬家啦',npc:'📚 小鹿',steps:[
   {text:'小鹿抱着一箱书站在门口：“你愿意先陪我做什么？”',choices:['先布置阅读角','先认识这间小屋'],responses:['先摆好桌子，再添一盏灯和一盆绿植。','那就来找一找，什么能照亮这间屋子？']},
   {text:'“有桌子、有灯、有植物，读书就舒服啦！”请验收“邻居的阅读角”委托。',require:'quest',id:'welcome'},
   {text:'“拍一张新家的照片，我们一起记住今天吧。”到摄影室保存一张作品。',require:'photo',need:1}],gift:'新邻居的欢迎星星',kind:'star'},
  {id:'garden-tea',name:'森林里的下午茶',npc:'🌿 小松鼠',steps:[
   {text:'“下午茶想用自己种出来的食材，你想先种什么？”',choices:['甜甜的草莓','脆脆的胡萝卜','清新的薄荷'],responses:['来种草莓，为果汁做准备！','来种胡萝卜，一起烤饼干！','来种薄荷，泡一杯清香的茶。']},
   {text:'“小苗已经长大啦。”在种植区至少收获一次。',require:'stat',stat:'harvested',need:1},
   {text:'“把心意做成一份料理，再送给等候的邻居吧。”完成一份餐厅订单。',require:'stat',stat:'delivered',need:1}],gift:'森林茶会花环',kind:'flower'},
  {id:'design-show',name:'我的第一次作品展',npc:'🎨 画画熊',steps:[
   {text:'“作品有自己的故事。先亲手制作一件家具吧。”',require:'stat',stat:'crafted',need:1},
   {text:'“一套完整的布置，会让主题更加清楚。”集齐并领取一套家具图册奖励。',require:'stat',stat:'sets',need:1},
   {text:'“给自己的布置留个纪念吧！”在摄影室保存一张作品到私人相册。',require:'photo',need:1}],gift:'第一次作品展纪念灯',kind:'lantern'},
 ],
 themes:[{id:'forest',name:'森林阅读'},{id:'stars',name:'星空探险'},{id:'sweet',name:'甜甜童话'},{id:'original',name:'我的原创'}],
});
export const lifeItemName=id=>id==='stars'?'小屋星星':LIFE_CATALOG.materials[id]||LIFE_CATALOG.market.find(x=>x.id===id)?.name||id;
export function careerLevel(xp,job){return [0,5,15,30,job==='designer'?45:60].filter(x=>xp>=x).length;}
export function currentLifeOrder(state){const i=state.orderSerial%6,recipe=LIFE_CATALOG.recipes[[0,1,2,1,0,2][i]];return {id:'order-'+state.orderSerial,recipe:recipe.id,name:recipe.name,npc:['小鹿','月亮兔','小松鼠','画画熊','小松鼠','糖糖'][i],reward:{stars:5,wood:2,cloth:1}};}

// No saleable credit. Fill only the ingredients needed for the current order.
export function starterKit(state){
 const dish=currentLifeOrder(state).recipe;
 if(state.inventory[dish]>0)return null;
 const [crop,ingredient]=Object.keys(LIFE_CATALOG.recipes.find(r=>r.id===dish).cost);
 const seed=state.inventory[crop]<2&&!state.seeds[crop]&&!state.plots.some(p=>p?.crop===crop);
 const extra=!state.inventory[ingredient];
 if(state.stars>=Number(seed)+Number(extra))return null;
 return {seed:seed?crop:null,extra:extra?ingredient:null};
}

export function careerGoalHint(task,progress,xp){
 const left=Math.max(0,task.need-progress),xpLeft=Math.max(0,task.xp-xp);
 const goal={
  crafted:'再制作 '+left+' 件家具',sets:'再集齐 '+left+' 套主题家具',
  harvested:'再收获 '+left+' 份作物',watered:'再浇水 '+left+' 次',
  cooked:'再做 '+left+' 份料理',delivered:'再送 '+left+' 份订单',
 }[task.stat];
 return [left&&(goal||'进度还差 '+left),xpLeft&&'还差 '+xpLeft+' 点经验'].filter(Boolean).join('，');
}

export function storyStep(story){
 const chapter=LIFE_CATALOG.chapters[story.chapter],step=chapter?.steps[story.step];
 if(!step)return step;
 if(chapter.id==='garden-tea'&&story.step===2){
   const chosen=story.choices.find(c=>c.chapter===chapter.id&&c.step===0)?.choice;
   const recipe=['juice','cookies','tea'][chapter.steps[0].choices.indexOf(chosen)];
   if(recipe)return {...step,recipe,text:'请完成一份'+lifeItemName(recipe)+'的订单。若邻居点了别的，先送完当前单。做过也算。'};
 }
 if(story.step!==1)return step;
 if(chapter.id==='new-neighbor'&&story.detour==='look-around'){
  return {text:'小鹿想在晚上读书。哪一件能照亮书页？',choices:['书架','台灯','地毯'],answer:'台灯'};
 }
 if(chapter.id==='garden-tea'){
  const chosen=story.choices.find(c=>c.chapter===chapter.id&&c.step===0)?.choice;
  const crop=['berry','carrot','mint'][chapter.steps[0].choices.indexOf(chosen)];
  if(crop)return {...step,crop,text:'你选了'+chosen+'。收获一次这种作物就能继续，已经收过也算。'};
 }
 return step;
}
