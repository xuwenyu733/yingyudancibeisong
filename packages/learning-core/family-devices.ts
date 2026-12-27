import { sealedFormat, unsealArchive } from './protected-archive';
import { ref } from '@client/utils/reactivity';
import { request } from '@client/api/http';
import { errorMessage } from '@client/utils/format';
import { capturePracticeProfile, familyDeviceSession, practiceProfileIsCurrent, rememberPracticeChild } from './practice-storage';
import type { useGuardianPage } from './use-guardian-page';

type Device = { id:string; name:string; createdAt:string; lastSeenAt:string; current:boolean };

type ArchiveScope = Pick<ReturnType<typeof useGuardianPage>, 'start' | 'current' | 'load'>;

function useArchiveTransfer(guardian: () => ArchiveScope, onImported?: () => void) {
  const transfer = ref<{nickname:string; grade:number; count:number; archive:string} | undefined>(undefined);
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
  function preview(f: ReturnType<typeof JSON.parse>) {
    // Never submit the original file. Only a v1 archive with the expected
    // fields can reach the preview, and an adult must confirm the import.
    if (!f || f.format !== 'wordquest.review.v1' || typeof f.nickname !== 'string' ||
        !f.nickname.trim() || f.nickname.length>12 || !Number.isInteger(f.grade) || f.grade<1 || f.grade>9 ||
        !Number.isInteger(f.count) || f.count<0 || f.count>5100 || typeof f.words !== 'string' ||
        !/^[a-zA-Z0-9+/]*={0,2}$/.test(f.words) || f.words.length!==4*Math.ceil(f.count*14/3) ||
        typeof f.source !== 'string' || !/^[a-f0-9]{64}$/.test(f.source) ||
        typeof f.checksum !== 'string' || !/^[a-f0-9]{64}$/.test(f.checksum) ||
        typeof f.textbookId !== 'string' || !/^[\w.-]{1,128}$/.test(f.textbookId) ||
        typeof f.paceWithReviews !== 'boolean' || !Number.isInteger(f.newWordsPerDay) ||
        f.newWordsPerDay<1 || f.newWordsPerDay>30 || Object.keys(f).length!==10) throw Error();
    const { format, source, nickname, grade, textbookId, newWordsPerDay, paceWithReviews, count, words, checksum } = f;
    const archive = JSON.stringify({format,source,nickname,grade,textbookId,newWordsPerDay,paceWithReviews,count,words,checksum});
    transfer.value = {nickname,grade,count,archive};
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
      preview(JSON.parse(text));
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
    field.accept = '.json,application/json';
    field.onchange = async () => {
      const file = field.files?.[0];
      done();
      if (!file || pick !== seq || !page.current(owner)) return;
      try {
        if (!/\.json$/i.test(file.name) || file.size < 120 || file.size > 136000) throw Error();
        const f = JSON.parse(await file.text());
        if (pick !== seq || !page.current(owner)) return;
        if (f?.format===sealedFormat) {
          lockedFile.value=JSON.stringify(f);
          transferMessage.value='在本设备输入导出时设置的迁移口令。口令不会上传。';
        } else {
          preview(f);
          transferMessage.value='这是旧版未加密文件，请妥善保管，迁入并核对后再删除文件。';
        }
      } catch {
        if (pick === seq && page.current(owner)) transferMessage.value = '请使用旧离线版从家长中心导出的学习文件（.json）。';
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
    const data = {username:importAccount.value.trim(),password:importPassword.value,archive:current.archive};
    importPassword.value = '';
    credentialRevision.value++;
    try {
      const result = await request<{childId:string;replayed:boolean;count:number}>('/children/offline-import',{ method:'POST',data });
      if(!page.current(owner))return;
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
      if(page.current(owner))transferMessage.value = errorMessage(e) + ' 原档案不受影响，同一文件可以重试。';
    } finally {
      if(page.current(owner)) importing.value = false;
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
  const opened = ref(false);
  const files = useArchiveTransfer(guardian);
  function cancelRevoke() {
    deviceAccount.value = devicePassword.value = selectedDevice.value = '';
  }
  function closeDevices() {
    files.clearTransfer();
    cancelRevoke();
    devices.value = [];
    deviceNotice.value = '';
    connected.value = familyDeviceSession();
    loadingDevices.value = opened.value = false;
  }
  function deviceTime(time:string) {
    const d = new Date(time);
    const n = (num:number) => String(num).padStart(2,'0');
    return (d.getMonth()+1) + '月' + d.getDate() + '日 ' + n(d.getHours()) + ':' + n(d.getMinutes());
  }
  async function listDevices() {
    const p = guardian().start();
    if (!p || !familyDeviceSession(p.session.token) || loadingDevices.value) return;
    opened.value = loadingDevices.value = true;
    cancelRevoke();
    deviceNotice.value = '';
    try {
      const result = await request<{ items:Device[] }>('/auth/devices');
      if (guardian().current(p)) devices.value = result.items;
    } catch (e) {
      if (guardian().current(p)) deviceNotice.value = errorMessage(e);
    } finally {
      if (guardian().current(p)) loadingDevices.value = false;
    }
  }
  function selectDevice(id:string) {
    cancelRevoke();
    if (devices.value.some(d => d.id === id && !d.current)) selectedDevice.value = id;
    deviceNotice.value = '';
  }
  async function revokeDevice() {
    const p = guardian().start();
    const id = selectedDevice.value;
    if (!p || !id || loadingDevices.value || !devices.value.some(d => d.id === id && !d.current)) return;
    loadingDevices.value = true;
    deviceNotice.value = '';
    const data = { username:deviceAccount.value.trim(), password:devicePassword.value };
    devicePassword.value = '';
    try {
      await request('/auth/devices/' + encodeURIComponent(id) + '/revoke',{ method:'POST', data });
      if (!guardian().current(p)) return;
      devices.value = devices.value.filter(d => d.id !== id);
      cancelRevoke();
      deviceNotice.value = '已退出这次登录。该设备下次连接时需要重新登录。';
    } catch (e) {
      if (guardian().current(p)) deviceNotice.value = errorMessage(e);
    } finally {
      if (guardian().current(p)) loadingDevices.value = false;
    }
  }
  return { ...files, connected, devices, selectedDevice, deviceAccount, devicePassword, deviceNotice, loadingDevices, opened,
    closeDevices, deviceTime, listDevices, selectDevice, cancelRevoke, revokeDevice };
}
