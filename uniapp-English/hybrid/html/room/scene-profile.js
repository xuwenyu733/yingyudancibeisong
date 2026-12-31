/** 个人主页视图；只使用传入的 room API（getProfile/checkIn/setProfileGender/setProfileName），不访问存储。另行引入 shop.css。 */
import { buildMonthCalendar, previousDay, badgeTierForLevel, BADGE_TIERS, MAX_AVATAR_BYTES, validAvatar, xpForLevel } from './profile.mjs';
import {createBadgeEmblem,badgeProgressionTitle} from './badge-art.mjs';
import {createAchievementEmblem,achievementTitle} from './achievement-art.mjs';
import {activeElementFor,typingCandidate} from './dom.mjs';
import {validRoomLabel} from './companion-extra.mjs';
import {bindRoomThemeButton} from './theme.mjs';
import {acquisitionCaption} from './acquisition-time.mjs';
let profileSequence=0;
const SVG = 'http://www.w3.org/2000/svg';
const number = value => Number.isFinite(value) ? value : 0;
const format = value => number(value).toLocaleString('zh-CN');
const hoursText = seconds => {
  const s = number(seconds);
  if (s < 60) return s + " 秒";
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h} 小时 ${m} 分钟` : `${m} 分钟`;
};

/** Local file only: validate its bytes, decode, center-crop and reduce before persistence. */
export async function prepareAvatar(file, win = globalThis, { signal } = {}) {
  const checkCanceled = () => { if (signal?.aborted) throw new Error('头像上传已取消'); };
  checkCanceled();
  const mime=typeof file?.type==='string'?file.type.split(';',1)[0].trim().toLowerCase():'';
  let type=mime==='image/jpg'?'image/jpeg':mime;
  if (type && type!=='application/octet-stream' && !['image/jpeg', 'image/png', 'image/webp'].includes(type)) throw new Error('请选择 JPG、PNG 或 WebP 图片');
  if (file.size===0) throw new Error('这张图片是空文件。请确认图片已保存完整，再重新选择。');
  if (!Number.isSafeInteger(file.size) || file.size < 0) throw new Error('无法读取图片大小，请先把图片保存到本机。');
  if (file.size > 10 * 1024 * 1024) throw new Error('图片超过 10MB，请选择小一些的图片。');
  const bytes = await file.slice(0, 12).arrayBuffer().then(buffer => new Uint8Array(buffer), () => {
    throw new Error('图片无法读取，请重新选择手机里的图片。');
  });
  checkCanceled();
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
  const webp = String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  // Some Android providers omit the type. Match the bytes, never the file suffix.
  if (!type || type==='application/octet-stream') type=jpeg?'image/jpeg':png?'image/png':webp?'image/webp':'';
  if (!(type === 'image/jpeg' && jpeg || type === 'image/png' && png || type === 'image/webp' && webp)) throw new Error('图片内容与格式不符，请重新选择');
  const url = win.URL.createObjectURL(file.type===type?file:file.slice(0,file.size,type));
  try {
    const image = await new Promise((resolve, reject) => {
      const image = new win.Image();
      let timer;
      const cleanup = () => { image.onload = image.onerror = null; signal?.removeEventListener('abort', cancel); if (timer !== undefined) win.clearTimeout?.(timer); };
      const cancel = () => { cleanup(); reject(new Error('头像上传已取消')); };
      image.onload = () => { cleanup(); resolve(image); };
      image.onerror = () => { cleanup(); reject(new Error('图片无法读取，请换一张图片')); };
      signal?.addEventListener('abort', cancel, { once: true });
      timer = win.setTimeout?.(() => { cleanup(); reject(new Error('图片读取超时，请重新选择')); }, 15000);
      image.src = url;
    });
    checkCanceled();
    if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 40_000_000) throw new Error('图片尺寸过大，请选择 4000 万像素以内的图片');
    const canvas = win.document.createElement('canvas');
    canvas.width = canvas.height = 192;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('当前浏览器暂时无法处理图片');
    context.fillStyle = '#fff6e2'; context.fillRect(0, 0, 192, 192);
    context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 192, 192);
    for (const quality of [.88, .75, .6, .4]) {
      const data = canvas.toDataURL('image/jpeg', quality);
      if (data.length <= MAX_AVATAR_BYTES && validAvatar(data)) return data;
    }
    throw new Error('图片压缩失败，请换一张图片');
  } finally { win.URL.revokeObjectURL(url); }
}

// Level crests are shared by the HUD and progression only. Achievements have
// their own ID-specific collectible artwork and never inherit the current tier.
const badgeEmblem=createBadgeEmblem;

function foxAvatar(parent, gender) {
  const art = parent.ownerDocument.createElementNS(SVG, 'svg');
  art.setAttribute('viewBox', '0 0 96 96');
  art.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs) => { const node = parent.ownerDocument.createElementNS(SVG, tag); for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value)); art.append(node); return node; };
  // A simple, recognisable face even at 36 px. No IDs to collide between rooms.
  const fur = gender === 'female' ? '#eb884e' : '#ec8b37';
  add('circle', {cx:48,cy:48,r:48,fill:'#fff0cc'});
  add('path', {d:'M22 96Q24 75 48 75T74 96Z',fill:gender==='female'?'#bc5875':'#368476'});
  add('path', {d:'M15 51Q6 31 14 11Q18 7 37 25Q48 20 59 25Q78 7 82 11Q90 31 81 51Z',fill:'#a54e2e'});
  add('path', {d:'M17 49Q11 31 17 17L37 32H59L79 17Q85 31 79 49Z',fill:'#ffb093'});
  add('path', {d:'M12 48Q20 22 48 22Q76 22 84 48L90 55Q84 79 48 83Q12 79 6 55Z',fill:fur});
  add('path', {d:'M6 55Q19 49 34 60L48 64L62 60Q77 49 90 55Q84 79 48 83Q12 79 6 55Z',fill:'#fff9eb'});
  add('path', {d:'M33 70Q48 45 63 70Z',fill:'#fff9eb'});
  for (const x of [31,65]) {
    if(gender==='female') add('path',{d:'M'+(x-5)+' 50q5-9 10 0',stroke:'#482e28','stroke-width':3.6,'stroke-linecap':'round',fill:'none'});
    else {
      add('ellipse',{cx:x,cy:48,rx:4,ry:5.5,fill:'#402f26'});
      add('circle',{cx:x+1,cy:46,r:1.4,fill:'#fff'});
    }
    add('ellipse',{cx:x<48?22:74,cy:58,rx:6,ry:3.5,fill:'#ffad94',opacity:0.85});
  }
  add('path',{d:'M42 60Q48 57 54 60C54 67 42 67 42 60Z',fill:'#412b26'});
  add('path',{d:'M39 67Q44 73 48 65Q52 73 57 67',stroke:'#58382d','stroke-width':2.5,'stroke-linecap':'round',fill:'none'});
  if(gender==='female') {
    add('path',{d:'M58 25Q43 8 41 23T58 29Q74 43 73 26T58 25Z',fill:'#c44562'});
    add('circle',{cx:57,cy:26,r:5,fill:'#ffcc70'});
  } else if(gender==='male') {
    add('path',{d:'M24 30Q31 11 48 14T70 30Q44 24 24 30Z',fill:'#397e9f'});
    add('path',{d:'M26 28Q46 23 75 29Q78 35 56 33Q39 29 26 31Z',fill:'#275b79'});
  } else {
    add('path',{d:'M48 25Q31 26 31 13Q45 12 48 25Z',fill:'#67a86b'});
    add('path',{d:'M47 25Q48 8 64 8Q63 23 47 25Z',fill:'#347d5b'});
  }
  return art;
}

export function createProfilePanel({ root, api, pointsLabel = '积分' } = {}) {
  if (!root?.ownerDocument || !api || typeof api.getProfile !== 'function') throw new TypeError('个人主页需要房间根节点与 getProfile API');
  const doc = root.ownerDocument, win = doc.defaultView, events = new win.AbortController(), listen = { signal: events.signal };
  const label = typeof pointsLabel === 'string' && pointsLabel.trim() ? pointsLabel : '积分';
  let disposed = false, opened = false, profile = null, pending = false, returnFocus = null, hudReady = false, nameDirty = false, openFrame = 0, displayedAvatar = null, badgeSignature = '',selectedLevelTier=null;
  let profileSignature = '', refreshing = false, refreshSerial = 0, weeklySignature = '', calendarSignature = '', archiveSignature = '';

  function el(tag, className, text, parent) { const node = doc.createElement(tag); if (tag === 'button') node.type = 'button'; if (className) node.className = className; if (text !== undefined) node.textContent = text; parent?.append(node); return node; }

  // The account button and wallet are siblings, with independent click/focus targets.
  const wallet = root.querySelector('.room-shop__wallet');
  const avatarButton = el('button', 'room-profile-entry');
  avatarButton.setAttribute('aria-label', '个人主页');
  avatarButton.setAttribute('aria-haspopup', 'dialog');
  avatarButton.setAttribute('aria-expanded', 'false');
  avatarButton.title = '打开个人主页';
  const smallAvatar = el('span', 'room-profile-entry-face', undefined, avatarButton);
  smallAvatar.setAttribute('aria-hidden', 'true');
  smallAvatar.append(foxAvatar(smallAvatar, 'none'));
  const editMark = doc.createElementNS(SVG, 'svg');
  editMark.setAttribute('viewBox','0 0 20 20');
  editMark.setAttribute('aria-hidden','true');
  const pencil = doc.createElementNS(SVG, 'path');
  pencil.setAttribute('fill','currentColor');
  pencil.setAttribute('d','m3 13 9.4-9.4 4 4L7 17l-5 1zM13.6 2.4l1-1a1.4 1.4 0 0 1 2 0l2 2a1.4 1.4 0 0 1 0 2l-1 1Z');
  editMark.append(pencil);
  avatarButton.append(editMark);
  wallet?.before(avatarButton);

  // HUD：等级徽章 + 入口按钮
  const hud = el('div', 'room-hud room-hud-right', null, root);
  // 快捷签到（v2.7/batch1）：今天未签时 HUD 上直接签到，不用开面板。
  const hudQuick = el('button', 'room-profile-hud-quick', '签到', hud);
  hudQuick.hidden = true;
  hudQuick.setAttribute('aria-label', '快捷签到');
  const quickStatus = el('span', 'room-profile-quick-status', '', hud);
  quickStatus.setAttribute('role','status');
  quickStatus.setAttribute('aria-live','polite');
  let quickTimer = 0;
  function quickMessage(message = '', failed = false) {
    win.clearTimeout(quickTimer);
    quickStatus.classList.toggle('failed', failed);
    quickStatus.textContent = message;
    if (message) quickTimer = win.setTimeout(() => {
      if (!disposed) quickStatus.textContent = '';
    }, failed ? 7000 : 3500);
  }
  const levelBadge = el('button', 'room-profile-level', null, hud);
  levelBadge.setAttribute('aria-label', '查看我的等级');
  levelBadge.setAttribute('aria-haspopup','dialog');
  const hudEmblem = el('span', 'room-profile-hud-emblem', null, levelBadge);
  el('span', 'room-profile-level-num', 'Lv.1', levelBadge);
  const hudLevel = el('span', 'room-profile-level-name', '小小学员', levelBadge);
  const hudStreak = el('span', 'room-profile-hud-streak', '', levelBadge);
  hudStreak.hidden = true;

  // 面板
  const panel = el('section', 'room-profile', null, root);
  panel.hidden = true;
  panel.setAttribute('aria-label', '个人主页');
  panel.id = 'room-profile-' + (++profileSequence);
  avatarButton.setAttribute('aria-controls', panel.id);
  levelBadge.setAttribute('aria-controls', panel.id);
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'false'); panel.tabIndex = -1;
  const header = el('header', 'room-profile-header', null, panel);
  const title = el('h2', null, '我的主页', header);
  el('span', 'room-profile-sub', null, title).textContent = '换头像、改昵称，看看新勋章。';
  const themeButton = el('button', 'room-profile-theme', '护眼', header);
  const themeBinding=bindRoomThemeButton({root,button:themeButton,api});
  const closeButton = el('button', 'room-profile-close', '×', header);
  closeButton.setAttribute('aria-label', '关闭个人主页');
  closeButton.addEventListener('click', () => close(true), listen);

  const body = el('div', 'room-profile-body', null, panel);

  // 头像 + 昵称
  const identity = el('section', 'room-profile-card room-profile-identity', null, body);
  const avatarRow = el('div', 'room-profile-avatar-row', null, identity);
  const avatarBox = el('div', 'room-profile-avatar', null, avatarRow);
  const avatarActions = el('div', 'room-profile-avatar-actions', null, avatarRow);
  const uploadAvatar = el('button', 'edit-button room-profile-upload', '从相册上传头像', avatarActions);
  uploadAvatar.type = 'button';
  const clearAvatar = el('button', 'edit-button room-profile-reset-avatar', '恢复默认头像', avatarActions);
  clearAvatar.type = 'button'; clearAvatar.hidden = true;
  const avatarInput = el('input', 'room-profile-file', undefined, avatarActions);
  avatarInput.type = 'file'; avatarInput.accept = 'image/jpeg,image/png,image/webp'; avatarInput.hidden = true;
  avatarInput.setAttribute('aria-label', '选择头像图片');
  el('small', 'room-profile-avatar-help', 'JPG / PNG / WebP · 最大 10 MB', avatarActions);
  const identityStatus = el('p', 'room-profile-identity-status', '', identity);
  identityStatus.setAttribute('role', 'status'); identityStatus.setAttribute('aria-live', 'polite');
  // The storage namespace may contain a private child identifier, never offer it as a friend ID.
  const publicId=api.getSocialIdentity?.()?.publicId;
  const accountId=typeof publicId==='string'&&/^PET-[A-F0-9]{10}$/.test(publicId)?publicId:null;
  uploadAvatar.addEventListener('click', () => {
    if (pending || disposed) return;
    identityStatus.textContent = '请选择一张头像图片。';
    try {
      // Keep the native file picker in the original tap's user activation.
      avatarInput.click();
    } catch { identityStatus.textContent = '没有打开相册，请重试或更新手机浏览器。'; }
  }, listen);
  avatarInput.addEventListener('cancel', () => {
    if (!pending && !disposed) identityStatus.textContent = '未更换头像，可以重新选择。';
  }, listen);
  avatarInput.addEventListener('change', () => { const file = avatarInput.files?.[0]; avatarInput.value = ''; if (file) void uploadPhoto(file); }, listen);
  // Only a re-encoded crop is staged here. Never write a file or a draft to an account
  // before the user confirms it, and discard it if this profile closes.
  let candidate=null, activeRead=null;
  const choice=el('section','room-profile-choice',undefined,identity);
  choice.setAttribute('aria-label','头像预览');choice.hidden=true;
  const preview=el('div','room-profile-choice-image',undefined,choice);
  const explain=el('p','room-profile-choice-info','',choice);
  const saveChoice=el('button','edit-button room-profile-choice-save','用作头像',choice);
  const cancelChoice=el('button','edit-button room-profile-choice-cancel','取消',choice);
  explain.id=panel.id+'-preview';
  saveChoice.setAttribute('aria-describedby',explain.id);
  function discardPhoto(){
    candidate=null;explain.textContent='';choice.hidden=true;avatarRow.hidden=false;preview.replaceChildren();
    updateIdentityButtons();
  }
  function showPhoto(value){
    candidate={value};
    if(value){
      const image=el('img','','',preview);image.src=value;image.alt='新头像预览';
      explain.textContent='只保存裁好的小图。请避开真实姓名、校服和住址。';
      saveChoice.textContent='用作头像';
    }else{
      preview.append(foxAvatar(preview,profile?.gender||'none'));
      explain.textContent='恢复默认头像会替换现在用的照片。';
      saveChoice.textContent='确认恢复';
    }
    choice.hidden=false;avatarRow.hidden=true;identityStatus.textContent='预览中，还没有保存。';
    updateIdentityButtons();
    cancelChoice.focus({preventScroll:true});
    choice.scrollIntoView?.({block:'center'});
  }
  cancelChoice.addEventListener('click',()=>{
    if(!candidate||pending)return;
    discardPhoto();identityStatus.textContent='已取消，原头像没有改变。';
    uploadAvatar.focus({preventScroll:true});
  },listen);
  saveChoice.addEventListener('click',async()=>{
    const selected=candidate;
    if(!selected||pending||disposed||!opened)return;
    await saveIdentity(()=>api.setProfileAvatar(selected.value),()=>{
      if(candidate===selected)discardPhoto();
      return selected.value?'头像已更新。':'已恢复默认头像。';
    });
    if(opened&&!disposed&&!candidate)uploadAvatar.focus({preventScroll:true});
  },listen);
  clearAvatar.addEventListener('click',()=>{
    if(opened&&!disposed&&!pending&&!candidate)showPhoto(null);
  },listen);
  const genderButtons = el('div', 'room-profile-genders', null, identity);
  const styleLabel = el('span', 'room-profile-styles-label', '默认头像', genderButtons);
  genderButtons.setAttribute('role','group');
  genderButtons.setAttribute('aria-label','选择默认头像');
  for (const [gender, text] of [['male', '男孩'], ['female', '女孩']]) {
    const button = el('button', 'room-profile-gender', null, genderButtons);
    button.dataset.gender = gender;
    button.append(foxAvatar(button, gender));
    el('span', null, text, button);
    button.addEventListener('click', () => pickGender(gender), listen);
  }
  const nameRow = el('div', 'room-profile-name-row', null, identity);
  const nameInput = el('input', 'room-profile-name', null, nameRow);
  nameInput.maxLength = 40;
  nameInput.setAttribute('aria-label', '昵称');
  nameInput.placeholder = '给自己起个昵称';
  nameInput.addEventListener('input', () => { nameDirty = true; }, listen);
  const saveName = el('button', 'edit-button', '保存', nameRow);
  const accountActions=el('div','room-profile-account-id',null,identity);
  if(accountId){
    el('strong','','我的小屋 ID · 只给认识的朋友',accountActions);
    const code=el('code','',accountId,accountActions);
    const copyId=el('button','','复制小屋ID',accountActions);
    copyId.addEventListener('click',async()=>{
      try{
        if(!win.navigator?.clipboard?.writeText)throw new Error();
        await win.navigator.clipboard.writeText(accountId);
        if(opened&&!disposed)identityStatus.textContent='小屋 ID 已复制。';
      }catch{
        if(!opened||disposed)return;
        win.getSelection?.()?.selectAllChildren?.(code);
        identityStatus.textContent='请长按或选中小屋 ID 后复制。';
      }
    },listen);
    if(typeof api.openFriends==='function'){
      const friends=el('button','','打开朋友',accountActions);
      friends.addEventListener('click',()=>{close(true);api.openFriends();},listen);
    }
  }else if(typeof api.getAccountId==='function'){
    el('strong','','当前没有可分享的好友 ID。',accountActions);
  }
  saveName.addEventListener('click', () => setName(), listen);

  // 等级 + 经验
  const level = el('section', 'room-profile-card room-profile-level-card', null, body);
  const levelTitle = el('button', 'room-profile-level-title room-profile-current-badge', null, level);
  levelTitle.setAttribute('aria-label','查看当前等级勋章获得时间');levelTitle.setAttribute('aria-expanded','false');
  const levelEmblem = el('span', 'room-profile-main-emblem', null, levelTitle);
  el('span', 'room-profile-level-big', 'Lv.1', levelTitle);
  const levelName = el('span', 'room-profile-level-desc', null, levelTitle);
  const bar = el('div', 'room-profile-bar', null, level);
  const barFill = el('div', 'room-profile-bar-fill', null, bar);
  const barText = el('div', 'room-profile-bar-text', null, level);
  const tierName = el('p', 'room-profile-tier-name', '', level);
  const tierPreview = el('div', 'room-profile-tier-preview', null, level);
  tierPreview.setAttribute('aria-label', '等级勋章进阶');
  for (const tier of BADGE_TIERS) {
    const cell = el('button', 'room-profile-tier-step', null, tierPreview); cell.dataset.tier = tier.id;
    cell.setAttribute('aria-expanded','false');cell.addEventListener('click',()=>showLevelBadgeDetail(tier.id),listen);
    badgeEmblem(cell, tier); el('span', '', `${tier.minLevel} 级`, cell); cell.title = `${badgeProgressionTitle('none',tier.rank)} · ${tier.name}`;
    el('small', 'room-profile-tier-state', '', cell);
  }
  const levelDetail=el('section','room-profile-tier-detail',null,level);levelDetail.id=`room-profile-tier-detail-${++profileSequence}`;levelDetail.hidden=true;levelDetail.setAttribute('role','status');levelDetail.setAttribute('aria-label','等级勋章获得记录');
  const levelDetailArt=el('span','room-profile-tier-detail-art',null,levelDetail),levelDetailCopy=el('div','room-profile-tier-detail-copy',null,levelDetail);
  const levelDetailTitle=el('strong','',null,levelDetailCopy),levelDetailThreshold=el('p','',null,levelDetailCopy),levelDetailTime=el('p','room-acquired-time',null,levelDetailCopy);
  const levelDetailClose=el('button','room-profile-tier-detail-close','收起详情',levelDetailCopy);levelDetailClose.setAttribute('aria-label','收起等级勋章详情');levelDetailClose.addEventListener('click',hideLevelBadgeDetail,listen);
  levelTitle.setAttribute('aria-controls',levelDetail.id);for(const step of tierPreview.children)step.setAttribute('aria-controls',levelDetail.id);
  function hideLevelBadgeDetail(){selectedLevelTier=null;levelDetail.hidden=true;levelTitle.setAttribute('aria-expanded','false');for(const step of tierPreview.children)step.setAttribute('aria-expanded','false');}
  function showLevelBadgeDetail(id,{scroll=true}={}){
    if(disposed||!profile)return;const tier=BADGE_TIERS.find(item=>item.id===id);if(!tier)return;
    const saved=profile.levelBadges?.find(item=>item.id===id),unlocked=saved?!!saved.unlocked:number(profile.level)>=tier.minLevel;
    selectedLevelTier=id;levelDetail.hidden=false;
    const gender=profile.gender==='male'?'male':profile.gender==='female'?'female':'none',artKey=`${gender}:${id}`;
    if(levelDetailArt.dataset.key!==artKey){levelDetailArt.replaceChildren();badgeEmblem(levelDetailArt,tier,'level',gender);levelDetailArt.dataset.key=artKey;}
    for(const[node,text]of [[levelDetailTitle,`${badgeProgressionTitle(gender,tier.rank)} · ${saved?.name||tier.name}`],[levelDetailThreshold,`等级门槛：${saved?.minLevel||tier.minLevel} 级`],[levelDetailTime,acquisitionCaption({acquiredAt:saved?.acquiredAt,unlocked})]])if(node.textContent!==text)node.textContent=text;
    levelTitle.setAttribute('aria-expanded',String(id===badgeTierForLevel(profile.level).id));for(const step of tierPreview.children)step.setAttribute('aria-expanded',String(step.dataset.tier===id));
    if(scroll)levelDetail.scrollIntoView?.({block:'nearest'});
  }
  levelTitle.addEventListener('click',()=>{if(profile)showLevelBadgeDetail(badgeTierForLevel(profile.level).id);},listen);
  level.addEventListener('click',event=>{if(!event.target.closest?.('button')&&profile)showLevelBadgeDetail(badgeTierForLevel(profile.level).id);},listen);
  const unlockGoal = el('section', 'room-profile-unlock-goal', null, level);
  unlockGoal.setAttribute('aria-label', '下一枚等级徽章');
  const unlockArt = el('span', 'room-profile-unlock-art', '', unlockGoal);
  const unlockCopy = el('div', 'room-profile-unlock-copy', null, unlockGoal);
  el('span', 'room-profile-unlock-eyebrow', '下一枚，等你点亮', unlockCopy);
  const unlockTitle = el('strong', 'room-profile-unlock-title', '', unlockCopy);
  const unlockText = el('p', 'room-profile-unlock-text', '', unlockCopy);
  const unlockTrack = el('div', 'room-profile-unlock-track', null, unlockCopy);
  unlockTrack.setAttribute('role', 'progressbar'); unlockTrack.setAttribute('aria-valuemin', '0'); unlockTrack.setAttribute('aria-valuemax', '100');
  const unlockFill = el('span', '', null, unlockTrack);
  const unlockAction = el('button', 'edit-button room-profile-unlock-action', '查看签到奖励', unlockCopy);
  unlockAction.addEventListener('click', () => { checkin.scrollIntoView({ block: 'nearest', behavior: 'auto' }); (checkinButton.disabled ? checkin : checkinButton).focus({ preventScroll: true }); }, listen);

  // 学习数据
  const stats = el('section', 'room-profile-stats', null, body);
  for (const key of ['study', 'streak', 'total', 'month', 'recent']) {
    const cell = el('div', 'room-profile-stat', null, stats);
    el('div', 'room-profile-stat-value', '–', cell).dataset.value = key;
    el('div', 'room-profile-stat-name', { study: '练习用时', streak: '连续坚持', total: '累计签到', month: '本月签到', recent: '近 30 天' }[key], cell);
  }
  const timeNote = el('p', 'room-profile-time-note', '只统计获得积分的练习，旧档案可能含估算时间。', body);
  timeNote.hidden = true;
  // 近 7 天签到点阵（周报，v2.7/batch1）
  const weekly = el('div', 'room-profile-weekly', null, body);
  weekly.hidden = true;

  // 签到
  const checkin = el('section', 'room-profile-card', null, body);
  checkin.tabIndex = -1;
  el('h3', null, '每日签到', checkin);
  const checkinPreview = el('p', 'room-profile-checkin-preview', '今天还没有签到。', checkin);
  const nextBadgeLine = el('p', 'room-profile-next-badge', '', checkin);
  const checkinButton = el('button', 'edit-button edit-primary', '签到', checkin);
  const checkinTomorrow = el('p', 'room-profile-checkin-tomorrow', '', checkin);
  const checkinResult = el('p', 'room-profile-checkin-result', '', checkin);
  checkinResult.setAttribute('role', 'status'); checkinResult.setAttribute('aria-live', 'polite');
  // 补签卡（v2.7/batch1）：花积分补上昨天的缺口，每月限 3 次。
  const makeupRow = el('div', 'room-profile-makeup', null, checkin);
  const makeupButton = el('button', 'edit-button', '', makeupRow);
  makeupButton.hidden = true;
  const makeupConfirm=el('div','room-profile-makeup-confirm',undefined,makeupRow);
  makeupConfirm.hidden=true;makeupConfirm.setAttribute('role','group');makeupConfirm.setAttribute('aria-label','确认补签日期');
  makeupConfirm.id=panel.id+'-makeup';makeupButton.setAttribute('aria-controls',makeupConfirm.id);
  const makeupCopy=el('p','','',makeupConfirm);makeupCopy.id=makeupConfirm.id+'-price';
  const cancelMakeup=el('button','edit-button','先不补签',makeupConfirm);
  const approveMakeup=el('button','edit-button','确认补签',makeupConfirm);
  approveMakeup.setAttribute('aria-describedby',makeupCopy.id);
  let makeupQuote=null,dayTimer=0;
  function resetMakeup(){
    makeupQuote=null;makeupConfirm.hidden=true;makeupButton.setAttribute('aria-expanded','false');
  }
  makeupButton.addEventListener('click',()=>{
    if(disposed||pending||makeupButton.hidden)return;
    const target=previousDay(anchorToday()),cost=number(profile?.makeupCost||100);
    if(!target||!cost||number(profile?.balance)<cost)return;
    makeupQuote={target,cost,balance:profile.balance};
    const date=Number(target.slice(5,7))+' 月 '+Number(target.slice(8))+' 日';
    makeupCopy.textContent='补签 '+date+' 需要 '+cost+' '+label+'，还剩 '+(profile.balance-cost)+' '+label+'。只补签到记录，不发经验和签到积分。';
    makeupConfirm.hidden=false;makeupButton.setAttribute('aria-expanded','true');
    cancelMakeup.focus({preventScroll:true});makeupConfirm.scrollIntoView?.({block:'nearest'});
  },listen);
  cancelMakeup.addEventListener('click',()=>{
    if(pending)return;
    resetMakeup();makeupButton.focus();
  },listen);
  approveMakeup.addEventListener('click',()=>{
    if(!makeupQuote||pending||disposed)return;
    const {target}=makeupQuote;
    resetMakeup();checkin.focus({preventScroll:true});void doMakeUp(target);
  },listen);
  function scheduleCalendar(){
    win.clearTimeout(dayTimer);
    const now=new Date();
    const delay=profile?.calendarZone==='Asia/Shanghai'?86400000-((now.getTime()+8*3600000)%86400000)
      :profile?.calendarZone&&profile.calendarZone!=='local'?60000
      :new Date(now.getFullYear(),now.getMonth(),now.getDate()+1).getTime()-now.getTime();
    dayTimer=win.setTimeout(()=>{
      if(disposed)return;
      if(!doc.hidden)refresh(true);
      scheduleCalendar();
    },Math.max(1000,delay+60));
  }
  function onWake(){
    if(!disposed&&!doc.hidden){refresh(true);scheduleCalendar();}
  }
  doc.addEventListener('visibilitychange',onWake,listen);
  win.addEventListener('pageshow',onWake,listen);
  const calHead = el('div', 'room-profile-calendar-head-row', null, checkin);
  const calPrev = el('button', 'room-profile-calendar-nav', '‹', calHead);
  const calTitle = el('span', 'room-profile-calendar-title', '', calHead);
  const calNext = el('button', 'room-profile-calendar-nav', '›', calHead);
  calPrev.setAttribute('aria-label', '上一个月'); calNext.setAttribute('aria-label', '下一个月');
  // v2.7：点击标题直接回到当前月份（翻页后快速回位）。
  calTitle.setAttribute('role', 'button');
  calTitle.tabIndex = 0;
  calTitle.setAttribute('aria-label', '回到当前月份');
  const backToThisMonth = () => {
    const current = anchorToday().slice(0, 7);
    if (viewMonth !== current) { viewMonth = current; renderCalendar(buildMonthCalendar(signedDates, anchorToday(), viewMonth)); }
  };
  calTitle.addEventListener('click', backToThisMonth, listen);
  calTitle.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); backToThisMonth(); } }, listen);
  const calendar = el('div', 'room-profile-calendar', null, checkin);
  checkinButton.addEventListener('click', () => doCheckIn(), listen);
  calPrev.addEventListener('click', () => shiftMonth(-1), listen);
  calNext.addEventListener('click', () => shiftMonth(1), listen);
  let viewMonth = null, signedDates = [], thisToday = null, calendarStampsReady = false, lastStampedDates = new Set();
  // 今日格就是盖章入口；事件只绑定在稳定日历容器，刷新格子时不累积监听器。
  const stampToday = event => {
    const cell = event.target.closest?.('[data-checkin-today="true"]');
    if (!cell || !calendar.contains(cell)) return;
    if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault(); void doCheckIn(false);
  };
  calendar.addEventListener('click', stampToday, listen);
  calendar.addEventListener('keydown', stampToday, listen);
  function todayLocal() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }
  function anchorToday() { return thisToday || todayLocal(); }
  // 本地翻月：用 checkInDates 重新算目标月，不用再打接口。
  function shiftMonth(delta) {
    if (!viewMonth) return;
    const year = Number(viewMonth.slice(0, 4)), month = Number(viewMonth.slice(5, 7));
    const base = month + delta, nextYear = year + Math.floor((base - 1) / 12), nextMonth = ((base - 1 + 12) % 12) + 1;
    viewMonth = `${nextYear}-${String(nextMonth).padStart(2, '0')}`;
    renderCalendar(buildMonthCalendar(signedDates, anchorToday(), viewMonth));
  }

  // 成就藏品：每个里程碑有自己的造型，独立于等级勋章。
  const badges = el('section', 'room-profile-card', null, body);
  el('h3', null, '成就收藏', badges);
  const achievementStyle = el('p', 'room-profile-achievement-style', '', badges);
  // v2.10：未选择性别时提示先选择，才能观看男孩/女孩专属勋章外观
  const genderWallHint = el('p', 'room-profile-gender-hint room-profile-gender-hint--wall', '', badges);
  // 搜索过滤（v2.7/batch1）
  const badgeSearch = el('input', 'room-profile-badge-search', null, badges);
  badgeSearch.type = 'search';
  badgeSearch.placeholder = '搜索成就或解锁条件…';
  badgeSearch.setAttribute('aria-label', '搜索成就');
  // 勋章详情条（点击勋章展开描述与解锁日期，v2.7/batch1）
  const badgeDetail = el('div', 'room-profile-badge-detail', '', badges);
  badgeDetail.hidden = true;
  badgeDetail.addEventListener('click', () => { badgeDetail.hidden = true; }, listen);
  badgeSearch.addEventListener('input', () => renderBadges(profile?.badges || []), listen);
  const badgeGrid = el('div', 'room-profile-badges', null, badges);
  const badgeDetails = new Map();
  function showBadgeDetail(cell) {
    const detail = badgeDetails.get(cell?.dataset.profileBadge);
    if (!detail || disposed) return;
    badgeDetail.hidden = false; badgeDetail.replaceChildren();
    const artwork=el('span','room-profile-achievement-detail-art',null,badgeDetail);
    createAchievementEmblem(artwork,detail.badge,detail.gender);
    const copy=el('div','room-profile-achievement-detail-copy',null,badgeDetail);
    el('strong','',achievementTitle(detail.badge,detail.gender),copy);
    el('p','',detail.text,copy);el('p','room-acquired-time',detail.when,copy);el('small','','点击此处收起',copy);
    badgeDetail.scrollIntoView({ block: 'nearest' });
  }
  // 卡片会随数据刷新替换；只在稳定容器绑定一次，避免 AbortSignal 留住旧卡片。
  badgeGrid.addEventListener('click', event => showBadgeDetail(event.target.closest('[data-profile-badge]')), listen);
  badgeGrid.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { const cell = event.target.closest('[data-profile-badge]'); if (cell) { event.preventDefault(); showBadgeDetail(cell); } } }, listen);

  // 存档管理（v2.17/F6）：一键备份、导出下载、从文件恢复、最近几次备份就地恢复/删除。
  const parentSettings = el('details', 'room-profile-parent-settings', null, body);
  const parentSummary=el('summary', null, '家长设置 · 备份与恢复', parentSettings);
  parentSettings.id=panel.id+'-backups';
  el('p', 'room-profile-parent-hint', '请和家长一起操作。恢复之前，先备份现在的小屋。', parentSettings);
  const archiveUi = el('section', 'room-profile-card room-profile-archive', null, parentSettings);
  archiveUi.setAttribute('aria-label','存档管理');
  el('p', 'room-profile-archive-hint', '保留最近 3 份快照，优先保留手动备份。导出的 JSON 文件不含相册和好友。', archiveUi);
  const archiveActions = el('div', 'room-profile-archive-actions', null, archiveUi);
  const backupNow = el('button', 'edit-button', '立即备份', archiveActions);
  const exportSave = el('button', 'edit-button', '导出存档', archiveActions);
  exportSave.setAttribute('aria-label','导出存档（下载 JSON）');
  const importFile = el('input', 'room-profile-file', undefined, archiveActions);
  importFile.type = 'file'; importFile.accept = 'application/json,.json,text/plain,application/octet-stream'; importFile.hidden = true;
  importFile.setAttribute('aria-label', '选择存档 JSON 文件');
  const importSaveButton = el('button', 'edit-button', '从文件恢复', archiveActions);
  const archiveStatus = el('p', 'room-profile-archive-status', '', archiveUi);
  archiveStatus.setAttribute('role', 'status'); archiveStatus.setAttribute('aria-live', 'polite');
  const archiveList = el('ul', 'room-profile-archive-list', null, archiveUi);
  archiveList.hidden = true;
  el('span', 'room-profile-archive-list-label', '最近备份', archiveList);
  const hasBackupApi = () => typeof api?.listBackups === 'function' && typeof api?.createBackup === 'function';
  const setArchiveBusy = busy => { if (!hasBackupApi()) return; backupNow.disabled = exportSave.disabled = importSaveButton.disabled = busy; for (const item of archiveList.querySelectorAll('button')) item.disabled = busy; };
  function renderArchiveList(backups) {
    if (disposed || !hasBackupApi()) return;
    const list = Array.isArray(backups) ? backups : [];
    const signature = JSON.stringify(list);
    if (signature === archiveSignature) return;
    archiveSignature = signature;
    archiveList.replaceChildren();
    el('span', 'room-profile-archive-list-label', '最近备份', archiveList);
    archiveList.hidden = list.length === 0;
    if (!list.length) return;
    for (const entry of list) {
      const item = el('li', 'room-profile-archive-item', null, archiveList);
      const copy = el('span', 'room-profile-archive-item-copy', null, item);
      const when = new Date(entry.at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second:'2-digit' });
      el('strong', null, entry.note || '备份', copy);
      el('small', null, when+' · '+entry.id.slice(-5), copy);
      const restore = el('button', 'edit-button', '恢复', item);
      restore.setAttribute('aria-label','恢复 '+when+' '+entry.id.slice(-5));
      restore.addEventListener('click', () => { if(win.confirm('恢复 '+when+' 的布置？这会替换对应房间，建议先导出当前存档。'))void restoreFromBackup(entry); }, listen);
      const remove = el('button', 'edit-button room-profile-archive-remove', '删除', item);
      remove.setAttribute('aria-label', `删除 ${entry.note || '备份'}`);
      remove.setAttribute('aria-label','删除 '+when+' '+entry.id.slice(-5));
      remove.addEventListener('click', () => {if(win.confirm('删除 '+when+' 的备份？删除后不能恢复。'))void removeOneBackup(entry);}, listen);
    }
  }
  function refreshArchives(silent) {
    if (disposed || !hasBackupApi()) return;
    if (!silent) archiveStatus.textContent = '';
    try {
      const result = api.listBackups();
      if (disposed) return;
      if (result?.ok) {renderArchiveList(result.backups);if(result.message)archiveStatus.textContent=result.message;}
      else if (!silent) archiveStatus.textContent = result?.message || '暂时无法读取备份列表';
    } catch { if (!disposed && !silent) archiveStatus.textContent = '暂时无法读取备份列表'; }
  }
  async function doBackupNow() {
    if (disposed || !hasBackupApi() || pending) return;
    pending = true; setArchiveBusy(true); archiveStatus.textContent = '正在生成完整存档…';
    try {
      const result = await api.createBackup('手动备份');
      if (disposed) return;
      if (result?.ok) { archiveStatus.textContent = result.message || '备份已保存'; renderArchiveList(result.backups); }
      else archiveStatus.textContent = result?.message || '备份失败，请重试';
    } catch { if (!disposed) archiveStatus.textContent = '备份失败，请重试'; }
    finally { pending = false; if (!disposed) { setArchiveBusy(false); lastRefresh = 0; refresh(); } }
  }
  async function doExportSave() {
    if (disposed || pending || typeof api?.exportSave !== 'function') return;
    if(!win.confirm('导出的文件可能含昵称、头像和房间记录，仅供家长保管。确认下载到本机？'))return;
    pending = true; setArchiveBusy(true); archiveStatus.textContent = '正在生成存档文件…';
    try {
      const result = await api.exportSave();
      if (disposed) return;
      if (result?.ok && typeof result.json === 'string') {
        if(typeof win.DevicePhotos?.saveRoom==='function' &&
           ['https://appassets.androidplatform.net','http://127.0.0.1:39862'].includes(win.location?.origin)){
          const outcome=await win.DevicePhotos.saveRoom(result.json);
          if(disposed)return;
          archiveStatus.textContent=outcome==='saved'?'系统已完成小屋备份导出。':
            outcome==='cancel'?'已取消，原小屋仍保留。':outcome===true?'请在系统窗口中选择保存位置。':
            '导出未完成，请检查手机空间和保存位置，原小屋仍保留。';
          return;
        }
        const blob = new win.Blob([result.json], { type: 'application/json' });
        const paired=!!doc.querySelector?.('meta[name="wq-family-paired"]');
      const url=paired
        ? await new Promise((resolve,reject)=>{
           const reader=new win.FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);
          })
        : win.URL.createObjectURL(blob);
        if(disposed){if(!paired)win.URL.revokeObjectURL(url);return;}
        const link = doc.createElement('a');
        link.href = url; link.download = `pet-room-save-${new Date().toISOString().slice(0, 10)}.json`;
        doc.body.append(link); link.click(); link.remove();
        if(!paired)win.setTimeout(()=>win.URL.revokeObjectURL(url),1500);
      archiveStatus.textContent = '已请求导出 JSON 存档。请在系统保存界面确认，取消时不会写入文件。';
      } else archiveStatus.textContent = result?.message || '导出失败，请重试';
    } catch { if (!disposed) archiveStatus.textContent = '导出失败，请重试'; }
    finally { pending = false; if (!disposed) setArchiveBusy(false); }
  }
  async function restoreFromBackup(entry) {
    if (disposed || pending || typeof api?.restoreBackup !== 'function') return;
    pending = true; setArchiveBusy(true); archiveStatus.textContent = '正在恢复备份…';
    try {
      const result = await api.restoreBackup(entry.id);
      if (disposed) return;
      archiveStatus.textContent = result?.ok === true ? (result.message || '备份已恢复，重新挂载房间后生效') : (result?.message || '恢复失败，请重试');
      if (result?.ok === true) renderArchiveList(api.listBackups()?.backups || []);
    } catch { if (!disposed) archiveStatus.textContent = '恢复失败，请重试'; }
    finally { pending = false; if (!disposed) setArchiveBusy(false); }
  }
  async function removeOneBackup(entry) {
    if (disposed || pending || typeof api?.removeBackup !== 'function') return;
    pending = true; setArchiveBusy(true);
    try {
      const result = await api.removeBackup(entry.id);
      if (disposed) return;
      if (result?.ok) { archiveStatus.textContent = '已删除这份备份'; renderArchiveList(result.backups); }
      else archiveStatus.textContent = result?.message || '删除失败，请重试';
    } catch { if (!disposed) archiveStatus.textContent = '删除失败，请重试'; }
    finally { pending = false; if (!disposed) setArchiveBusy(false); }
  }
  async function importFromFile(file) {
    if (disposed || pending || typeof api?.importSave !== 'function') return;
    if (!file) return;
    if(file.name&&!/\.json$/i.test(file.name)){archiveStatus.textContent='请选择小屋导出的 .json 文件。';return;}
    if(file.size>8*1024*1024){archiveStatus.textContent='文件超过 8 MB，请核对是否为导出的小屋存档。';return;}
    pending = true; setArchiveBusy(true); archiveStatus.textContent = '正在读取存档文件…';
    try {
      const json = await file.text();
      if (disposed || panel.hidden) return;
      let archive;
      try{archive=JSON.parse(json)}catch{ /* Offer a file-specific retry before confirmation. */ }
      if(archive?.format==='pet-room-database-recovery'){
        archiveStatus.textContent='这是联机小屋的冲突备份。请在原来的小屋打开“更多 → 存档备份 → 从下载文件预览装修”。';
        return;
      }
      const rooms=archive?.estate?.rooms;
      const house=archive?.format==='pet-estate-save'&&archive.version===1&&Array.isArray(rooms)&&rooms.length>0;
      const legacy=archive?.format===1&&archive.economy;
      if((!house&&!legacy)||!archive.profile||typeof archive.profile!=='object'){
        archiveStatus.textContent='这不是可用的小屋备份。学习记录请从家长中心导入，小屋文件请重新选择。';
        return;
      }
      const detail=house?'文件包含 '+rooms.length+' 层小屋。':'这是旧版房间备份。';
      if(!win.confirm(detail+'确定恢复吗？联机版只替换已有楼层的装修，本机版会替换整屋。')){
        archiveStatus.textContent='已取消，当前小屋保持不变。';return;
      }
      if(disposed || panel.hidden)return;
      const result = await api.importSave(json);
      if (disposed) return;
      archiveStatus.textContent = result?.ok === true ? (result.message || '存档已写入，重新挂载房间后生效') : (result?.message || '存档文件无效，请确认是导出的 JSON');
    } catch { if (!disposed) archiveStatus.textContent = '存档文件读取失败'; }
    finally { pending = false; if (!disposed) setArchiveBusy(false); }
  }
  backupNow.addEventListener('click', () => void doBackupNow(), listen);
  exportSave.addEventListener('click', () => void doExportSave(), listen);
  importSaveButton.addEventListener('click', () => { if (!pending) importFile.click(); }, listen);
  importFile.addEventListener('change', () => { const file = importFile.files?.[0]; importFile.value = ''; if (file) void importFromFile(file); }, listen);
  archiveUi.hidden = !hasBackupApi();
  parentSettings.hidden = !hasBackupApi();
  if(hasBackupApi()){
    const jump=el('button','room-profile-backup-link','备份与恢复',accountActions);
    jump.type='button';jump.setAttribute('aria-controls',parentSettings.id);
    jump.addEventListener('click',()=>{
      parentSettings.open=true;
      parentSettings.scrollIntoView?.({block:'start',behavior:'instant'});
      parentSummary.focus?.({preventScroll:true});
    },listen);
  }

  function paintAvatars(next) {
    const gender = next.gender === 'female' ? 'female' : next.gender === 'male' ? 'male' : 'none';
    const key = gender + ':' + (next.avatar || '');
    if (displayedAvatar === key) return;
    displayedAvatar = key;
    const custom = Boolean(next.avatar && validAvatar(next.avatar));
    for (const target of [avatarBox, smallAvatar]) {
      if (!custom) {
        target.replaceChildren(foxAvatar(target, gender));
        continue;
      }
      const image = el('img', target === smallAvatar ? 'room-profile-entry-photo' : 'room-profile-avatar-photo');
      image.alt = target === smallAvatar ? '' : '我的头像';
      image.draggable = false;
      image.addEventListener('error', () => {
        if (!disposed && image.parentNode === target) target.replaceChildren(foxAvatar(target, gender));
      }, { once:true });
      image.src = next.avatar;
      target.replaceChildren(image);
    }
    clearAvatar.hidden = !next.avatar;
    for (const button of genderButtons.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(!custom && button.dataset.gender === gender));
      button.classList.toggle('selected', !custom && button.dataset.gender === gender);
    }
    styleLabel.textContent = custom ? '改用默认头像' : '默认头像';
  }
  function applyProfile(next) {
    // 解锁庆祝由 room 的全场撒花统一触发，主页只同步收藏状态。
    profile = next;
    body.classList.remove('room-profile-loading'); // 数据到位，撤下骨架屏
    const gender = next.gender === 'female' ? 'female' : next.gender === 'male' ? 'male' : 'none';
    if (typeof genderWallHint === 'object' && genderWallHint) {
      genderWallHint.hidden = gender !== 'none';
      genderWallHint.textContent = gender === 'none' ? '选择男孩或女孩，可查看两套独立成就造型。解锁条件和收藏记录保持一致。' : '';
    }
    achievementStyle.textContent=gender==='male'?'星际探险系列 · 每一个成就，都是一件独立藏品':gender==='female'?'晶彩花园系列 · 每一个成就，都有专属造型':'每个里程碑都有独立藏品，与等级勋章分别展示。';
    if (!nameDirty && activeElementFor(root) !== nameInput) nameInput.value = next.name || '';
    paintAvatars(next);
    avatarButton.title = next.name ? next.name + '的个人主页' : '打开个人主页';
    const tier = badgeTierForLevel(next.level);
    if (levelBadge.dataset.tier !== tier.id || levelBadge.dataset.gender !== gender) {
      hudEmblem.replaceChildren(); badgeEmblem(hudEmblem, tier, 'level', gender);
      levelEmblem.replaceChildren(); badgeEmblem(levelEmblem, tier, 'level', gender);
      levelBadge.dataset.tier = tier.id; levelBadge.dataset.gender = gender;
    }
    const designTitle=badgeProgressionTitle(gender,tier.rank);
    levelBadge.setAttribute('aria-label', `查看等级，${next.name || '我的小屋'}，${next.level || 1} 级，${tier.name}，${designTitle}`);
    levelBadge.title=`${designTitle} · ${tier.name}`;
    tierName.textContent = gender === 'none'
      ? '点亮下一枚勋章，看看它的新样子。'
      : `${designTitle} · ${tier.name}`;
    // 性别切换时同步重绘「进阶预览」里每个徽章的专属造型
    const previewGender = tierPreview.dataset.gender;
    if (previewGender !== gender) {
      tierPreview.dataset.gender = gender;
      for (const step of tierPreview.children) {
        const stepTier = BADGE_TIERS.find(item => item.id === step.dataset.tier);
        const span = step.querySelector('span');
        const old = step.querySelector('svg'); if (old) old.remove();
        const art = badgeEmblem(step, stepTier, 'level', gender);
        step.title=`${badgeProgressionTitle(gender,stepTier.rank)} · ${stepTier.minLevel}级起`;
        if (span && art) step.insertBefore(art, span);
      }
    }
    for (const step of tierPreview.children) {
      const stepTier = BADGE_TIERS.find(item => item.id === step.dataset.tier);
      const reached = stepTier.rank <= tier.rank;
      step.classList.toggle('reached', reached); step.classList.toggle('current', step.dataset.tier === tier.id);
      step.querySelector('.room-profile-tier-state').textContent = reached ? '已点亮' : '未解锁';
      step.setAttribute('aria-label', `${badgeProgressionTitle(gender,stepTier.rank)}，${stepTier.minLevel}级解锁，${reached ? '已点亮，查看获得时间' : '未解锁预览'}`);
    }
    if(selectedLevelTier)showLevelBadgeDetail(selectedLevelTier,{scroll:false});
    const nextTier = BADGE_TIERS.find(item => item.rank > tier.rank);
    unlockGoal.hidden = !nextTier;
    if (nextTier) {
      const artKey = `${gender}:${nextTier.id}`;
      if (unlockArt.dataset.key !== artKey) { unlockArt.replaceChildren(); badgeEmblem(unlockArt, nextTier, 'level', gender); unlockArt.dataset.key = artKey; }
      const targetXp = xpForLevel(nextTier.minLevel), startXp = xpForLevel(tier.minLevel);
      const currentXp = Math.max(startXp, Number.isFinite(next.xp) ? next.xp : xpForLevel(next.level) + number(next.levelInfo?.intoLevel));
      const progress = Math.max(0, Math.min(1, (currentXp - startXp) / Math.max(1, targetXp - startXp)));
      unlockTitle.textContent = `${badgeProgressionTitle(gender,nextTier.rank)} · ${nextTier.minLevel}级解锁`;
      unlockText.textContent = `还差 ${format(Math.max(0, targetXp - currentXp))} 经验。学习与签到积累经验，达标后自动点亮。`;
      unlockFill.style.width = `${Math.round(progress * 100)}%`;
      unlockTrack.setAttribute('aria-valuenow', String(Math.round(progress * 100)));
      unlockTrack.setAttribute('aria-label', `距离${nextTier.name}，已完成${Math.round(progress * 100)}%`);
    }
    levelBadge.querySelector('.room-profile-level-num').textContent = `Lv.${next.level || 1}`;
    hudLevel.textContent = next.levelName || '';
    // HUD 角标：已签显示连签天数；今天未签且有连续天数时提醒「今日未签」。
    const streakDays = number(next.streakDays);
    const remind = !next.todayChecked && streakDays > 0;
    hudStreak.textContent = next.todayChecked ? `连签${streakDays}天` : (remind ? '今日未签' : '');
    hudStreak.classList.toggle('warn', remind);
    hudStreak.hidden = streakDays === 0 && !remind;
    if (next.todayChecked && quickStatus.classList.contains('failed')) quickMessage();
    hudQuick.hidden = next.todayChecked;
    hudQuick.disabled = pending;
    hudQuick.textContent = next.todayChecked ? '已签到' : '签到';
    level.querySelector('.room-profile-level-big').textContent = `Lv.${next.level || 1}`;
    levelName.textContent = next.levelName || '';
    const info = next.levelInfo || {};
    const pct = Math.max(0, Math.min(1, number(info.progress)));
    barFill.style.width = `${(pct * 100).toFixed(1)}%`;
    barText.textContent = info.reached ? '已满级，签到只发积分' : `${format(info.intoLevel ?? 0)} / ${format(info.need ?? 1)} 经验`;
    body.querySelector('[data-value="study"]').textContent = hoursText(next.totalStudySeconds);
    timeNote.hidden = !next.totalStudySeconds;
    body.querySelector('[data-value="streak"]').textContent = `${number(next.streakDays)} 天`;
    body.querySelector('[data-value="total"]').textContent = `${number(next.totalCheckIns)} 次`;
    const statsData = next.stats || {};
    body.querySelector('[data-value="month"]').textContent = `${number(statsData.monthDays)} 天`;
    body.querySelector('[data-value="recent"]').textContent = `${number(statsData.last30Days)} 次`;
    // 近 7 天签到点阵（周报）
    const weekDays = statsData.weekly?.days || [];
    const weekSignature = JSON.stringify(statsData.weekly || null);
    if (weeklySignature !== weekSignature) {
      weeklySignature = weekSignature; weekly.textContent = ''; weekly.hidden = !weekDays.length;
      if (weekDays.length) {
        el('span', 'room-profile-weekly-label', `近 7 天签到 ${number(statsData.weekly?.checkedDays)} / 7`, weekly);
        const row = el('div', 'room-profile-weekly-days', null, weekly);
        for (const item of weekDays) {
          const dot = el('span', `room-profile-weekly-day${item.checked ? ' checked' : ''}`, String(item.date).slice(8), row);
          dot.title = `${item.date}${item.checked ? ' · 已签到' : ' · 未签到'}`;
          dot.setAttribute('aria-label', dot.title);
        }
      }
    }
    const hint = next.nextBadgeHint;
    nextBadgeLine.textContent = hint ? `下一枚:「${hint.name}」· ${hint.hint}` : '';
    nextBadgeLine.hidden = !hint;
    const cal = next.calendar || {};
    const priorDay=thisToday;
    if (cal.year && cal.month) {
      const thisMonth = `${cal.year}-${String(cal.month).padStart(2, '0')}`;
      if (viewMonth === null || viewMonth===priorDay?.slice(0,7)) viewMonth = thisMonth;
    }
    const todayCell = (cal.days || []).find(day => day.isToday);
    if (todayCell?.date) thisToday = todayCell.date;
    if(priorDay&&thisToday!==priorDay)checkinResult.textContent='';
    if(!dayTimer||priorDay!==thisToday)scheduleCalendar();
    renderCheckin();
    signedDates = Array.isArray(next.checkInDates) ? next.checkInDates.slice() : [];
    renderCalendar(buildMonthCalendar(signedDates, anchorToday(), viewMonth));
    renderBadges(next.badges || []);
    updateHudState();
    updateIdentityButtons();
  }
  function renderCheckin() {
    const today = profile?.todayReward, tomorrow = profile?.tomorrowReward;
    checkinButton.disabled = Boolean(profile?.todayChecked) || pending;
    const capped=profile?.levelInfo?.reached;
    const rewardText=reward=>capped?'已满级，'+label+' +'+reward.points:'经验 +'+reward.exp+' · '+label+' +'+reward.points;
    if (profile?.todayChecked) {
      checkinPreview.textContent = '今天已经签到啦。';
      checkinButton.textContent = '今日已签到';
      checkinTomorrow.textContent = tomorrow?'明天签到可得 '+rewardText(tomorrow):'';
    } else {
      checkinPreview.textContent = today?'签到可得 '+rewardText(today):'今天还没有签到。';
      checkinButton.textContent = '签到';
      checkinTomorrow.textContent = '';
    }
    // 补签卡：额度未满、余额足够、且“昨天”确实存在断签缺口时才显示；
    // 昨天已在签到记录里（正常连签）时不显示，避免点了才发现没缺口（后端也已加 unchanged 守卫不扣费）。
    const makeup = profile?.makeups || { count: 0 };
    const yesterday = previousDay(anchorToday());
    const yesterdaySigned = (profile?.checkInDates || []).includes(yesterday);
    const canMakeup = (profile?.checkInDates || []).some(d=>d<yesterday) && !yesterdaySigned && makeup.count < 3 && number(profile?.balance) >= number(profile?.makeupCost || 100);
    if(makeupQuote&&(!canMakeup||makeupQuote.target!==yesterday||makeupQuote.balance!==profile.balance||makeupQuote.cost!==number(profile.makeupCost||100))){
      resetMakeup();checkinResult.textContent='日期或积分有变化，请重新查看补签信息。';
    }
    makeupButton.hidden = !canMakeup;
    makeupButton.disabled = pending;
    makeupButton.textContent = `补签昨天（${number(profile?.makeupCost || 100)} ${label}，本月还可补 ${3 - number(makeup.count)} 次）`;
  }
  function renderCalendar(next) {
    const signature = JSON.stringify([next, anchorToday()]);
    if (signature === calendarSignature) return;
    calendarSignature = signature;
    calendar.textContent = '';
    if (!next) return;
    calTitle.textContent = `${next.year} 年 ${next.month} 月`;
    const showing = `${next.year}-${String(next.month).padStart(2, '0')}`;
    // 「下月」只能翻到当月为止：与当前月（anchorToday）比较，而不是与 viewMonth 自身比较
    // （后者恒成立，导致翻到上月后「下月」按钮永远禁用、回不到当月）。
    calNext.disabled = showing >= anchorToday().slice(0, 7);
    for (const weekday of ['日', '一', '二', '三', '四', '五', '六']) {
      const head = el('span', 'room-profile-calendar-head', weekday, calendar);
      head.setAttribute('aria-hidden', 'true');
    }
    const firstWeekday = new Date(Date.UTC(next.year, next.month - 1, 1)).getUTCDay();
    for (let index = 0; index < firstWeekday; index++) el('span', 'room-profile-calendar-spacer', '', calendar).setAttribute('aria-hidden', 'true');
    for (const day of next.days) {
      const cell = el('span',
        `room-profile-calendar-day${day.checked ? ' checked' : ''}${day.isToday ? ' today' : ''}`,
        null, calendar);
      el('span', 'room-profile-calendar-number', String(day.day), cell);
      if (day.checked) {
        const stamp = el('span', 'room-profile-calendar-stamp', '✓ 已盖章', cell);stamp.setAttribute('aria-hidden', 'true');
        if (calendarStampsReady && !lastStampedDates.has(day.date)) cell.classList.add('just-stamped');
      } else if (day.isToday) {
        cell.dataset.checkinToday = 'true'; cell.setAttribute('role', 'button'); cell.tabIndex = 0;
      }
      cell.title = day.checked ? `${day.date} · 伙伴盖过章啦` : day.isToday ? '点一下，给今天盖个章～' : day.date;
      cell.setAttribute('aria-label', `${day.date}${day.checked ? '，已盖章签到' : ''}${day.isToday ? '，今天' : ''}${day.isToday && !day.checked ? '，点击盖章签到' : ''}`);
    }
    lastStampedDates = new Set(signedDates); calendarStampsReady = true;
  }
  function renderBadges(list) {
    const signature = JSON.stringify([list, profile?.gender, profile?.nextBadgeHint, badgeSearch.value]);
    if (signature === badgeSignature) return;
    const focusedBadge=activeElementFor(root)?.closest?.('[data-profile-badge]');
    const focusedId=focusedBadge&&badgeGrid.contains(focusedBadge)?focusedBadge.dataset.profileBadge:null;
    badgeSignature = signature; badgeDetails.clear();
    badgeGrid.textContent = '';
    badgeDetail.hidden = true;
    const all = Array.isArray(list) ? list : [];
    // 进度总览：已解锁 N / M + 进度条（基于全量，不随搜索变化）
    const unlockedCount = all.filter(badge => badge.unlocked).length;
    if (all.length) {
      const progressWrap = el('div', 'room-profile-badge-progress', null, badgeGrid);
      el('span', 'room-profile-badge-progress-label', `已解锁 ${unlockedCount} / ${all.length}`, progressWrap);
      const track = el('div', 'room-profile-badge-progress-track', null, progressWrap);
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', String(all.length));
      track.setAttribute('aria-valuenow', String(unlockedCount));
      track.setAttribute('aria-label', `成就进度 ${unlockedCount}/${all.length}`);
      const fill = el('span', 'room-profile-badge-progress-fill', null, track);
      const pct = all.length ? Math.max(0, Math.min(1, unlockedCount / all.length)) : 0;
      fill.style.width = `${(pct * 100).toFixed(1)}%`;
      const nextGoal = profile?.nextBadgeHint;
      const locked = all.find(badge => !badge.unlocked && badge.id === nextGoal?.id) || all.find(badge => !badge.unlocked);
      if (locked) {
        const goal = el('div', 'room-profile-collection-goal', null, progressWrap);
        el('strong', '', `下一件成就 · ${achievementTitle(locked,profile?.gender)} · ${locked.name}`, goal);
        el('span', '', nextGoal?.id === locked.id ? nextGoal.hint : locked.description, goal);
      }
    }
    // 搜索过滤
    const query = String(badgeSearch.value || '').trim().toLowerCase();
    const filtered = query
      ? all.filter(badge => `${badge.name} ${achievementTitle(badge,profile?.gender)} ${badge.description}`.toLowerCase().includes(query))
      : all;
    if (query && !filtered.length) el('div', 'room-profile-badge-empty', '没有匹配的成就', badgeGrid);
    const groups = [['checkin', '签到成就'], ['study', '学习成就'], ['level', '等级成就'], ['growth', '成长成就']];
    for (const [category, title] of groups) {
      const items = (filtered.filter(badge => badge.category === category) || [])
        .sort((a, b) => Number(Boolean(b.unlocked)) - Number(Boolean(a.unlocked)));
      if (!items.length) continue;
      el('div', 'room-profile-badge-group-title', title, badgeGrid);
      for (const badge of items) {
        const cell = el('div', `room-profile-badge${badge.unlocked ? '' : ' locked'}`, null, badgeGrid);
        cell.setAttribute('role', 'button');
        cell.tabIndex = 0;
        cell.dataset.profileBadge = badge.id;
        const mark = el('span', 'room-profile-badge-mark', '', cell);
        const badgeGender = profile?.gender === 'female' ? 'female' : profile?.gender === 'male' ? 'male' : 'none';
        createAchievementEmblem(mark,badge,badgeGender);
        cell.dataset.artKind='achievement';
        mark.setAttribute('aria-hidden', 'true');
        const designTitle=achievementTitle(badge,badgeGender);
        el('div', 'room-profile-badge-name', designTitle, cell);
        el('div', 'room-profile-badge-milestone', badge.name, cell);
        cell.title = `${designTitle} · ${badge.description}${badge.unlocked ? '' : '（未解锁）'}`;
        cell.setAttribute('aria-label',`${designTitle}，${badge.name}，${badge.description}，${badge.unlocked?'已收藏':'未解锁预览'}`);
        el('span', 'room-profile-badge-state', badge.unlocked ? '已收藏' : '未解锁 · 预览', cell);
        el('div', 'room-profile-badge-desc', badge.description, cell);
        const goalHint = !badge.unlocked && profile?.nextBadgeHint?.id === badge.id ? profile.nextBadgeHint.hint : null;
        if (goalHint) el('span', 'room-profile-badge-goal-hint', goalHint, cell);
        const when=acquisitionCaption({acquiredAt:badge.acquiredAt,unlockedAt:badge.unlockedAt,unlocked:badge.unlocked});
        badgeDetails.set(badge.id,{badge,gender:badgeGender,when,text:`${badge.name}（${badge.unlocked ? '已解锁' : '未解锁'}）· ${badge.description}`});
      }
    }
    if(focusedId){const replacement=[...badgeGrid.querySelectorAll('[data-profile-badge]')].find(cell=>cell.dataset.profileBadge===focusedId);(replacement||badgeSearch).focus({preventScroll:true});}
  }
  function updateHudState() {
    levelBadge.classList.toggle('room-profile-level-new', Boolean(profile?.unlocked?.length));
  }
  let lastRefresh = 0;
  function refresh(force = false) {
    if (disposed || pending) return false;
    const now = Date.now();
    if (!force && (refreshing || now - lastRefresh < 500)) return false;
    lastRefresh = now;
    // Polling must not pulse every button's disabled style or replace unchanged
    // calendar nodes. Only actual user operations own the pending state.
    refreshing = true;
    const serial = ++refreshSerial;
    const resolve = result => {
      if (disposed || serial !== refreshSerial) return;
      refreshing = false;
      if (pending) return;
      if (!result || result.ok === false) {
        hudReady = false; const text = result?.message || '主页暂时打不开，请稍后重试。';
        if (checkinResult.textContent !== text) checkinResult.textContent = text;
        body.classList.remove('room-profile-loading');
      } else {
        hudReady = true;
        const next = result.profile || result, signature = JSON.stringify(next);
        if (profileSignature !== signature) { applyProfile(next); profileSignature = signature; }
        // Backups may change independently of profile data; their renderer also
        // keeps unchanged rows intact so focus and scroll position stay put.
        if (opened && !archiveUi.hidden) refreshArchives(true);
      }
    };
    const reject = () => { if (disposed || serial !== refreshSerial) return; refreshing = false; if (!pending) { hudReady = false; const text = '主页暂时打不开，请稍后重试。'; if (checkinResult.textContent !== text) checkinResult.textContent = text; body.classList.remove('room-profile-loading'); } };
    Promise.resolve().then(() => disposed ? null : api.getProfile()).then(resolve).catch(reject);
    return true;
  }
  function open() {
    if (disposed || opened) return;
    opened = true; returnFocus = activeElementFor(root);
    avatarButton.setAttribute('aria-expanded', 'true');
    if (!profile) body.classList.add('room-profile-loading');
    refresh(true);
    panel.hidden = false;
    root.dataset.roomProfileOpen = 'true';
    openFrame = win.requestAnimationFrame(() => { openFrame = 0; if (!disposed && opened) panel.classList.add('open'); });
    try { panel.focus({ preventScroll: true }); } catch { /* 面板可聚焦即可，失败不阻断 */ }
  }
  function close(returnTo) {
    if (disposed || !opened) return;
    opened = false;
    resetMakeup();
    if(activeRead){
      activeRead.abort();activeRead=null;pending=false;updateIdentityButtons();identityStatus.textContent='';
    }
    if(candidate){discardPhoto();if(!pending)identityStatus.textContent='';}
    avatarButton.setAttribute('aria-expanded', 'false');
    win.cancelAnimationFrame(openFrame); openFrame = 0;
    panel.classList.remove('open');
    panel.hidden = true;
    delete root.dataset.roomProfileOpen;
    if (returnTo && returnFocus?.focus) { try { returnFocus.focus(); } catch { /* 元素可能已销毁 */ } }
  }
  function pickGender(gender) {
    if (pending || !profile || (profile.gender === gender && !profile.avatar)) return;
    if(profile.avatar&&!win.confirm('选择默认形象会替换当前上传的头像，继续吗？'))return;
    saveIdentity(() => api.setProfileGender(gender));
  }
  function setName() {
    if (pending||candidate) return;
    const value = nameInput.value.trim();
    if (value && !validRoomLabel(value, 40)) {
      identityStatus.textContent = '昵称里要有看得见的字或表情，请去掉特殊控制符和尖括号。';
      nameInput.focus(); return;
    }
    saveIdentity(() => api.setProfileName(value), () => {
      if (nameInput.value.trim() !== value) return '上次的昵称已保存，新输入的昵称还没保存。';
      nameDirty = false;
      nameInput.value = value;
    });
  }
  function updateIdentityButtons() {
    saveName.disabled = uploadAvatar.disabled = clearAvatar.disabled = pending||Boolean(candidate);
    approveMakeup.disabled = cancelMakeup.disabled = pending;
    saveChoice.disabled = cancelChoice.disabled = pending;
    for (const button of genderButtons.querySelectorAll('button')) button.disabled = pending||Boolean(candidate);
    hudQuick.disabled = pending; checkinButton.disabled = pending || Boolean(profile?.todayChecked); makeupButton.disabled = pending;
  }
  // Show the saved snapshot immediately. Supersede any older read still in flight,
  // including a read started by opening the profile just before editing it.
  function identitySaved(result) {
    if (result?.ok !== true || disposed) return;
    const snapshot = result.profile || result.state;
    if (snapshot && Object.prototype.hasOwnProperty.call(snapshot, 'avatar')) paintAvatars(snapshot);
  }
  async function saveIdentity(operation, success) {
    if (pending || disposed) return;
    pending = true; updateIdentityButtons(); identityStatus.textContent = '保存中…';
    try {
      const result = await operation();
      if (disposed) return;
      if (!result || result.ok !== true) identityStatus.textContent = result?.message || '保存失败，请重试';
      else { identitySaved(result); identityStatus.textContent = success?.() || result?.message || '已保存'; }
    } catch { if (!disposed) identityStatus.textContent = '保存失败，请重试'; }
    finally { pending = false; if (!disposed) { updateIdentityButtons(); refresh(true); } }
  }
  async function uploadPhoto(file) {
    if (pending || disposed) return;
    if (typeof api.setProfileAvatar !== 'function') { identityStatus.textContent = '当前房间尚未接入头像保存'; return; }
    if(candidate)return;
    const reading=new win.AbortController();activeRead=reading;
    pending=true;updateIdentityButtons();identityStatus.textContent='正在裁剪并压缩图片…';
    try {
      const avatar=await prepareAvatar(file,win,{signal:reading.signal});
      if(disposed||!opened||activeRead!==reading)return;
      pending=false;activeRead=null;showPhoto(avatar);
    }catch(error){
      if(!disposed&&activeRead===reading)identityStatus.textContent=error?.message||'图片处理失败，请换一张图片。';
    }finally{
      if(activeRead===reading){activeRead=null;pending=false;if(!disposed)updateIdentityButtons();}
    }
  }
  nameInput.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !typingCandidate(event) && !event.repeat) { event.preventDefault(); setName(); }
  }, listen);
  let celebrateTimer = 0;
  function celebrate() {
    if (disposed) return;
    checkin.classList.remove('celebrate');
    void checkin.offsetWidth; // 重启动画
    checkin.classList.add('celebrate');
    win.clearTimeout(celebrateTimer);
    celebrateTimer = win.setTimeout(() => { if (!disposed) checkin.classList.remove('celebrate'); }, 380);
  }
  async function doCheckIn(quick) {
    if (disposed || pending || profile?.todayChecked) return;
    pending = true; updateIdentityButtons();
    quickMessage();
    hudQuick.setAttribute('aria-busy', 'true');
    checkinResult.textContent = '签到中…';
    const fail = result => {
      const reason = {
        UNSAVED_DRAWING: '请先保存手绘，再签到',
        ECONOMY_UNCONFIRMED: '请先确认上次操作，再签到',
        SYNC_CONFLICT: '请重新进屋核对存档，再签到',
        SYNC_LOCAL_WRITE_FAILED: '本机空间不足，请腾出空间再签到',
      }[result?.code];
      const detail = typeof result?.message === 'string' && /[\u4e00-\u9fff]/.test(result.message) ? result.message : '';
      const message = reason || '签到未确认，请重试';
      checkinResult.textContent = reason || detail || '签到失败或结果未确认，请稍后再试。';
      if (quick || !opened) quickMessage(message, true);
    };
    try {
      const result = await api.checkIn();
      if (disposed) return;
      if (result?.ok && !result.unchanged) {
        const points = result.pointsSettled === false ? '，积分稍后自动到账' : '';
        const badges = result.newBadges ? `，解锁 ${result.newBadges} 枚勋章！` : '';
        const levelUp = result.levelUps?.length ? `，升级到 Lv.${result.levelUps.at(-1)}！` : '';
        const capped = result.capped ? '（已满级，积分照发）' : '';
        const reward=Number.isFinite(result.exp)&&Number.isFinite(result.points)?'，经验 +'+result.exp+' · '+label+' +'+result.points:'';
        checkinResult.textContent='签到成功'+reward+points+levelUp+badges+capped;
        if (quick) quickMessage(result.pointsSettled === false ? '已签到，积分稍后到账' : '签到成功');
        celebrate();
      } else if (result?.unchanged) {
        checkinResult.textContent = '今天已经签到过了';
        if (quick) quickMessage('今天已经签到过了');
      } else fail(result);
    } catch { if (!disposed) fail(); }
    finally {
      pending = false;
      if (!disposed) { hudQuick.removeAttribute('aria-busy'); updateIdentityButtons(); refresh(true); }
    }
  }
  // 补签昨天（v2.7/batch1）：走 api.makeUpCheckIn，出错/成功都回显在签到结果行。
  async function doMakeUp(target) {
    if (disposed || pending) return;
    pending = true; updateIdentityButtons();
    checkinResult.textContent = '补签中…';
    try {
      const result = await api.makeUpCheckIn(target);
      if (disposed) return;
      if (result?.ok && !result.unchanged) {
        // 扣费失败时后端消息已含「积分暂未扣除（code）」说明，前端不再拼接误导性的“自动补扣”。
        const cost = result.pointsApplied!==false&&Number.isFinite(result.cost)?'，已扣 '+result.cost+' '+label:'';
        checkinResult.textContent = (result.message||'已补签 '+target)+cost+(result.stretched?'，连续天数接上了！':'');
        celebrate();
      } else if (result?.unchanged) {
        checkinResult.textContent = result?.message || '昨天已经在签到记录里了';
      } else {
        checkinResult.textContent = result?.message || '补签失败，请稍后再试';
      }
    } catch { if (!disposed) checkinResult.textContent = '补签失败，请稍后再试'; }
    finally { pending = false; if (!disposed) { updateIdentityButtons(); refresh(true); } }
  }
  hudQuick.addEventListener('click', () => doCheckIn(true), listen);
  for (const trigger of [levelBadge, avatarButton]) {
    trigger.addEventListener('click', () => {
      if (opened) { close(true); return; }
      open(); returnFocus = trigger;
    }, listen);
  }
  panel.addEventListener('click', event => { if (event.target === panel) close(false); }, listen);
  doc.addEventListener('keydown', event => {
    if (!opened || disposed || !(panel.contains(activeElementFor(root)) || hud.contains(activeElementFor(root)) || activeElementFor(root) === avatarButton)) return;
    if (event.key === 'Escape' && !typingCandidate(event)) {
      event.preventDefault();
      if(makeupQuote){resetMakeup();makeupButton.focus();}
      else if(candidate&&!pending)cancelChoice.click();
      else close(true);
    }
  }, listen);

  return {
    open, close,
    updateAvatar(snapshot) {
      if (disposed || !snapshot) return;
      paintAvatars(snapshot);
      // An independent host/bridge edit can land while the initial read is pending.
      if (!pending) refresh(true);
    },
    update(roomState) { // bootstrap 的 onState 调用
      const state = roomState && typeof roomState === 'object' ? roomState : {};
      const ready = state.ready === true || state.lifecycle === 'ready' || state.petState === 'ready';
      if (ready) levelBadge.disabled = false;
      // 房间就绪后拉一次主页数据，让 HUD 快捷签到立即可用（面板未开也能判断今日是否已签）。
      if (ready && !hudReady && !disposed) hudReady = refresh() || hudReady;
      if (opened) refresh();
    },
    dispose() {
      if (disposed) return; disposed = true; activeRead?.abort(); activeRead=null;candidate=null;preview.replaceChildren(); events.abort();themeBinding.dispose();
      win.cancelAnimationFrame(openFrame); openFrame = 0;
      win.clearTimeout(dayTimer);win.clearTimeout(celebrateTimer); win.clearTimeout(quickTimer); badgeDetails.clear();
      delete root.dataset.roomProfileOpen;
      panel.remove(); hud.remove(); avatarButton.remove();
    },
  };
}
