import {nicknameIssue} from './child-creation-request';
import { sealedFormat, unsealArchive } from './protected-archive';
import { ref } from '@client/utils/reactivity';
import { request } from '@client/api/http';
import { errorMessage } from '@client/utils/format';
import { capturePracticeProfile, familyDeviceSession, practiceProfileIsCurrent, rememberPracticeChild } from './practice-storage';
import type { useGuardianPage } from './use-guardian-page';

type Device = { alias?:string|null; id:string; name:string; createdAt:string; lastSeenAt:string; current:boolean };

type ArchiveScope = Pick<ReturnType<typeof useGuardianPage>, 'start' | 'current' | 'load'>;

function useArchiveTransfer(guardian: () => ArchiveScope, onImported?: () => void) {
  const transfer = ref<{nickname:string; grade:number; count:number; archive:string; summary:string} | undefined>(undefined);
  const importing = ref(false);
  const transferMessage = ref('');
  const importAccount = ref('');
  const importPassword = ref('');
  let pick = 0;
  let picking = false;
  const choosingArchive = () => picking;
  // Keep the chooser alive until Android delivers a selection or cancellation.
  let fileInput: HTMLInputElement | undefined;
  const lockedFile = ref('');
  const filePassword = ref('');
  // A platform password input can retain its native value even after v-model
  // is reset in the same turn. Replace it on submit, including failed retries.
  const credentialRevision = ref(0);
  async function preview(f: ReturnType<typeof JSON.parse>) {
    // Never submit the original file. Only a supported archive with the expected
    // fields can reach the preview, and an adult must confirm the import.
    const withLimit=f?.format==='wordquest.review.v2';
    if (!f || (!withLimit && f.format !== 'wordquest.review.v1') ||
        (withLimit && (!Number.isInteger(f.reviewLimitPerDay) || f.reviewLimitPerDay<0 || f.reviewLimitPerDay>40)) ||
        typeof f.nickname !== 'string' ||
        !!nicknameIssue(f.nickname) || !Number.isInteger(f.grade) || f.grade<1 || f.grade>9 ||
        !Number.isInteger(f.count) || f.count<0 || f.count>5100 || typeof f.words !== 'string' ||
        !/^[a-zA-Z0-9+/]*={0,2}$/.test(f.words) || f.words.length!==4*Math.ceil(f.count*14/3) ||
        typeof f.source !== 'string' || !/^[a-f0-9]{64}$/.test(f.source) ||
        typeof f.checksum !== 'string' || !/^[a-f0-9]{64}$/.test(f.checksum) ||
        typeof f.textbookId !== 'string' || !/^[\w.-]{1,128}$/.test(f.textbookId) ||
        typeof f.paceWithReviews !== 'boolean' || !Number.isInteger(f.newWordsPerDay) ||
        f.newWordsPerDay<1 || f.newWordsPerDay>30 || Object.keys(f).length!==(withLimit?11:10)) throw Error();
    const { format, source, nickname, grade, textbookId, newWordsPerDay, paceWithReviews, count, words, checksum } = f;
    const dataFields = {format,source,nickname,grade,textbookId,newWordsPerDay,paceWithReviews,
      ...(withLimit?{reviewLimitPerDay:f.reviewLimitPerDay}:{}),count,words};
    const archive = JSON.stringify({...dataFields,checksum});
    // The server always verifies the file. Detect accidental corruption here as
    // well when the browser has Web Crypto, before asking for a family password.
    if(globalThis.crypto?.subtle) {
      const bytes=new TextEncoder().encode(JSON.stringify(dataFields));
      const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
      if(Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')!==checksum)throw Error();
    }
    let due=0,wrong=0,capped=0;
    const data=atob(words);
    if(data.length!==count*14 || btoa(data)!==words)throw Error();
    const ids=new Set<string>();
    const today=Math.floor((Date.now()+8*3600000)/86400000);
    for(let offset=0;offset<data.length;offset+=14){
      const id=data.slice(offset,offset+8);
      const start=data.charCodeAt(offset+10)*256+data.charCodeAt(offset+11);
      const dueDay=data.charCodeAt(offset+12)*256+data.charCodeAt(offset+13);
      const level=data.charCodeAt(offset+8);
      if(ids.has(id) || level<1 || level>7 || start<18262 || dueDay<start)throw Error();
      ids.add(id);
      if(data.charCodeAt(offset+9))wrong++;
      if(data.charCodeAt(offset+9)===255)capped++;
      if(dueDay<=today)due++;
    }
    const summary=count?'待复习 '+due+' 词 · 错词 '+wrong+' 个'+(capped?'，含 '+capped+' 个历史错数达 255 次以上的词':'')+'。原文件只精确到日期，不计入今天新词额度。':'这份文件不含学习记录，仅会新建档案并迁入学习设置。';
    return {nickname,grade,count,archive,summary:summary+' 每日新词 '+newWordsPerDay+' 个，计入复习上限 '+(withLimit?f.reviewLimitPerDay:40)+' 题。'};
  }

  async function unlockArchive() {
    const page=guardian(), owner=page.start(), seq=pick;
    if (!owner || !lockedFile.value || importing.value) return;
    importing.value=true;
    const secret=filePassword.value;
    transferMessage.value='';
    filePassword.value='';
    credentialRevision.value++;
    try {
      const text=await unsealArchive(lockedFile.value,secret);
      if(seq!==pick||!page.current(owner))return;
      const checked=await preview(JSON.parse(text));
      if(seq!==pick||!page.current(owner))return;
      transfer.value=checked;
      lockedFile.value='';
      transferMessage.value='已在本机解锁。请确认孩子与接收账号。';
    } catch {
      if(seq===pick&&page.current(owner))transferMessage.value='解锁失败。请检查口令、文件完整性及本机安全连接。';
    } finally {
      if(seq===pick) {
        filePassword.value='';
        importing.value=false;
      }
    }
  }

  function clearTransfer() {
    filePassword.value = lockedFile.value = '';
    credentialRevision.value++;
    ++pick;
    picking = false;
    fileInput?.remove();
    fileInput = undefined;
    transfer.value = undefined;
    importAccount.value = importPassword.value = transferMessage.value = '';
    importing.value = false;
  }
  function chooseArchive() {
    const page = guardian(), owner = page.start();
    if (typeof document === 'undefined' || !owner || !familyDeviceSession() || importing.value) return;
    clearTransfer();
    const seq = pick;
    const field = document.createElement('input');
    fileInput = field;
    picking = true;
    field.type = 'file';
    field.hidden = true;
    document.body.appendChild(field);
    const done = () => {
      if (seq !== pick) return;
      picking = false;
      field.remove();
      fileInput = undefined;
    };
    field.addEventListener('cancel', done, {once:true});
    // Some providers declare exported JSON as plain text or a generic file.
    // The name, byte limit and archive format are checked separately below.
    field.accept = '.json,application/json,text/plain,application/octet-stream';
    field.onchange = async () => {
      const file = field.files?.[0];
      done();
      if (!file || pick !== seq || !page.current(owner)) return;
      let failure='文件格式不匹配，请从旧版重新导出 JSON 文件。';
      try {
        if (!/\.json$/i.test(file.name))throw Error();
        if(!Number.isSafeInteger(file.size)||file.size<120||file.size>136000){failure='请使用旧离线版从家长中心导出的学习文件。文件大小不符合当前版本，请重新导出。';throw Error();}
        failure='没有读到文件，请检查文件是否已下载到本机并允许读取。';
        const text=await file.text();
        if(!page.current(owner)||seq!==pick)return;
        if(text.length>136000||new TextEncoder().encode(text).byteLength>136000)throw Error();
        failure='请使用旧离线版从家长中心导出的学习文件（.json）。文件内容或版本不匹配。';
        const f=JSON.parse(text);
        if (pick !== seq || !page.current(owner)) return;
        if (f?.format===sealedFormat) {
          lockedFile.value=JSON.stringify(f);
          transferMessage.value='在本设备输入导出时设置的迁移口令。口令不会上传。';
        } else {
          const checked=await preview(f);
          if(seq!==pick||!page.current(owner))return;
          transfer.value=checked;
          transferMessage.value='这是旧版未加密文件，请妥善保管，迁入并核对后再删除文件。';
        }
      } catch {
        if (pick === seq && page.current(owner)) transferMessage.value = failure;
      }
    };
    try { field.click(); }
    catch { done(); transferMessage.value = '无法打开文件选择器，请在电脑家长中心导入。'; }
  }
  async function restoreArchive() {
    const page = guardian(), owner = page.start(), current = transfer.value;
    if(!owner || !familyDeviceSession() || importing.value || !current || !importAccount.value || importPassword.value.length<10) return;
    importing.value = true;
    transferMessage.value = '';
    const seq=pick;
    const data = {username:importAccount.value.trim(),password:importPassword.value,archive:current.archive};
    let received=false;
    importPassword.value = '';
    credentialRevision.value++;
    try {
      const result = await request<{childId:string;replayed:boolean;count:number}>('/children/offline-import',{ method:'POST',data });
      if(seq!==pick || !page.current(owner))return;
      if(!result || typeof result.childId!=='string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(result.childId) ||
          result.count!==current.count || typeof result.replayed!=='boolean') {
        throw Error('迁入结果还没确认，请刷新档案核对。');
      }
      received=true;
      if (onImported) {
        // The parent deliberately starts a new local profile from this file.
        // No server-side selection on a second device is overwritten.
        rememberPracticeChild(result.childId);
        clearTransfer();
        onImported();
        return;
      }
      clearTransfer();
      await page.load();
      if (!page.start() || !practiceProfileIsCurrent(owner)) return;
      transferMessage.value = (result.replayed?'这份学习档案已导入，没有重复创建。':'已另建档案，迁入 '+result.count+' 个学过的词。') +
        ' 请在本页上方选择「'+current.nickname+'」继续学习。';
    } catch(e) {
      if((received || seq===pick) && page.current(owner))transferMessage.value = received?'档案已迁入，列表刷新失败。请刷新档案，不必重新提交文件。':errorMessage(e) + ' 原档案不受影响，同一文件可以重试。';
    } finally {
      if(seq===pick && page.current(owner)) importing.value = false;
    }
  }
  return { lockedFile, filePassword, credentialRevision, unlockArchive, choosingArchive, chooseArchive, restoreArchive, clearTransfer, transfer, transferMessage, importing, importAccount, importPassword };
}

export function useFirstTransfer(onImported: () => void) {
  const owner = capturePracticeProfile();
  const canRestore = !!owner.account && !owner.childId && familyDeviceSession(owner.session.token);
  let active=true;
  const same = () => active && canRestore && practiceProfileIsCurrent(owner);
  const files = useArchiveTransfer(() => ({
    start: () => same() ? owner : undefined,
    current: same,
    load: async () => {},
  }), onImported);
  function disposeTransfer() {
    active=false;
    files.clearTransfer();
  }
  return { ...files, canRestore, disposeTransfer };
}

export function useFamilyDevices(guardian: () => ReturnType<typeof useGuardianPage>) {
  const connected = ref(familyDeviceSession());
  const devices = ref<Device[]>([]);
  const selectedDevice = ref('');
  const deviceAccount = ref('');
  const devicePassword = ref('');
  const deviceNotice = ref('');
  const loadingDevices = ref(false);
  const selection = ref(''), passwordVersion=ref(0);
  let generation=0;
  const opened = ref(false);
  const cursor=ref(''), renaming=ref(''), aliasText=ref(''), deviceCount=ref(0);
  function editAlias(device:Device) {
    cancelRevoke();renaming.value=device.id;aliasText.value=device.alias||'';
  }
  async function saveAlias() {
    const id=renaming.value, p=guardian().start();
    if(!p||!id||loadingDevices.value)return;
    const turn=++generation;
    loadingDevices.value=true;
    try{
      const value=await request<{alias:string}>('/auth/devices/'+encodeURIComponent(id)+'/alias',{method:'POST',data:{alias:aliasText.value}});
      if(turn===generation && guardian().current(p)){
        const row=devices.value.find(d=>d.id===id);
        if(row)row.alias=value.alias;
        renaming.value='';deviceNotice.value='设备别称已保存。';
      }
    }catch(e){if(turn===generation && guardian().current(p))deviceNotice.value=errorMessage(e)}
    finally{if(turn===generation && guardian().current(p))loadingDevices.value=false}
  }
  const files = useArchiveTransfer(guardian);
  function cancelRevoke() {
    renaming.value=aliasText.value='';
    deviceAccount.value = devicePassword.value = selectedDevice.value = '';
  }
  function collapseDevices() {
    generation++;
    selection.value='';
    cancelRevoke();
    passwordVersion.value++;
    devices.value = [];cursor.value='';deviceCount.value=0;
    deviceNotice.value = '';
    connected.value = familyDeviceSession();
    loadingDevices.value = opened.value = false;
  }
  function closeDevices() {
    collapseDevices();
    files.clearTransfer();
  }
  function deviceTime(time:string) {
    const timestamp=typeof time==='string'?Date.parse(time):NaN;
    if(!Number.isFinite(timestamp) || timestamp<=0 || timestamp>Date.now()+300000)return '时间待核对';
    const d = new Date(timestamp+8*3600000);
    const n = (num:number) => String(num).padStart(2,'0');
    return d.getUTCFullYear()+'年'+(d.getUTCMonth()+1)+'月'+d.getUTCDate()+'日 '+n(d.getUTCHours())+':'+n(d.getUTCMinutes())+' 北京时间';
  }
  type Listing = { items:Device[];nextCursor?:string;total?:number;selection?:string };
  const firstPage = () => request<Listing>('/auth/devices');
  function showListing(result: Listing, append = false) {
    const items = append ? [...devices.value,...result.items] : result.items;
    const total = result.total ?? items.length;
    if (!items.length || items.filter(d=>d.current).length!==1 ||
        !Number.isSafeInteger(total) || total<items.length ||
        new Set(items.map(d=>d.id)).size!==items.length) throw Error('登录记录已变化，请刷新后核对。');
    devices.value=items;
    cursor.value=result.nextCursor||'';
    selection.value=/^[a-f0-9]{64}$/.test(result.selection||'') ? result.selection! : '';
    deviceCount.value=total;
  }
  async function listDevices(more?:unknown) {
    const p = guardian().start();
    if (!p || !familyDeviceSession(p.session.token) || loadingDevices.value) return;
    const turn=++generation;
    const current=()=>turn===generation && guardian().current(p);
    opened.value = loadingDevices.value = true;
    cancelRevoke();
    deviceNotice.value = '';
    const after=more===true?cursor.value:'';
    try {
      if (after) {
        let next:Listing|undefined;
        try {
          next=await request<Listing>('/auth/devices?cursor='+encodeURIComponent(after));
        }catch(e) {
          if ((e as {status?:number})?.status!==409) throw e;
        }
        if (!current()) return;
        if (next && (!selection.value || next.selection===selection.value)) {
          showListing(next,true);
          return;
        }
      }
      const result=await firstPage();
      if (!current()) return;
      showListing(result);
      if (after) deviceNotice.value='登录记录已变化，已从头刷新，请重新核对。';
    } catch (e) {
      if (current()) {
        if(!after){devices.value=[];cursor.value='';deviceCount.value=0;}
        selection.value='';
        deviceNotice.value = errorMessage(e);
      }
    } finally {
      if (current()) loadingDevices.value = false;
    }
  }
  function selectDevice(id:string) {
    if (loadingDevices.value) return;
    cancelRevoke();
    if ((id==='others' && selection.value && deviceCount.value>1) ||
        devices.value.some(d => d.id===id && !d.current)) selectedDevice.value=id;
    deviceNotice.value='';
  }
  async function revokeDevice() {
    const p = guardian().start();
    const id = selectedDevice.value;
    const all = id==='others';
    if (!p || !id || loadingDevices.value || !deviceAccount.value.trim() || devicePassword.value.length<10) return;
    if (all ? !selection.value || deviceCount.value<=1 : !devices.value.some(d=>d.id===id && !d.current)) return;
    const turn=++generation;
    const current=()=>turn===generation && guardian().current(p);
    loadingDevices.value=true;
    deviceNotice.value='';
    const data={ username:deviceAccount.value.trim(), password:devicePassword.value,
      ...(all?{selection:selection.value}:{}) };
    devicePassword.value='';
    passwordVersion.value++;
    const revokePath=all?'/auth/devices/revoke-others':'/auth/devices/'+encodeURIComponent(id)+'/revoke';
    try {
      let response:{revoked:boolean|number};
      try {
        response=await request<{revoked:boolean|number}>(revokePath,{method:'POST',data});
        if (all ? typeof response.revoked!=='number' || !Number.isSafeInteger(response.revoked) || response.revoked<0 :
            response.revoked!==true) throw Error('未收到完整回执。');
      } catch(e) {
        if(!current())return;
        if((e as {status?:number})?.status===403){
          deviceNotice.value=errorMessage(e);
          return;
        }
        // Losing a response does not authorize a second write. A read-back may
        // confirm completion, never infer absence from one page of many.
        const check=await firstPage().catch(()=>null);
        if(!current())return;
        cancelRevoke();
        if(check)showListing(check);
        else selection.value='';
        const confirmed=check && !check.nextCursor && (all ? check.items.every(d=>d.current) : !check.items.some(d=>d.id===id));
        deviceNotice.value=confirmed ? (all?'已核对，只保留当前登录。':'已核对，这次登录已经退出。') :
          errorMessage(e)+(check?' 请核对最新列表。':' 请刷新设备列表核对。');
        return;
      }
      if(!current())return;
      cancelRevoke();
      devices.value=devices.value.filter(d=>all?d.current:d.id!==id);
      deviceCount.value=all?1:Math.max(1,deviceCount.value-1);
      selection.value='';
      cursor.value='';
      deviceNotice.value=all ? '已退出其他登录，当前设备可继续使用。' : '已退出这次登录。该设备下次连接时需要重新登录。';
      // The removed login may have been the pagination cursor. Rebuild both
      // the next cursor and the authorization scope from one current list.
      if(!all && deviceCount.value>1){
        const check=await firstPage().catch(()=>null);
        if(!current())return;
        if(check)showListing(check);
        else deviceNotice.value+=' 列表暂未刷新，请稍后重新读取。';
      }
    } catch(e) {
      if(current())deviceNotice.value=errorMessage(e);
    } finally {
      if(current())loadingDevices.value=false;
    }
  }
  return { ...files, deviceSelection:selection, devicePasswordVersion:passwordVersion, deviceCursor:cursor, deviceCount, renaming, aliasText, editAlias, saveAlias, connected, devices, selectedDevice, deviceAccount, devicePassword, deviceNotice, loadingDevices, opened,
    closeDevices, collapseDevices, deviceTime, listDevices, selectDevice, cancelRevoke, revokeDevice };
}
