import { sealArchive } from './protected-archive';
import { ref } from 'vue';
import { request } from '../api/http';
import type { useGuardianPage } from '../utils/use-guardian-page';

type Archive = { format: 'wordquest.review.v1'; count: number; nickname: string };

// Pass the snapshot only to an explicit OS file-creation dialog or the
// browser download action. Never send it to a remote service from this build.
function saveFile(archive: Awaited<ReturnType<typeof sealArchive>>) {
  const json = JSON.stringify(archive);
  const native = (window as Window & { DevicePhotos?: { saveStudy?: (s: string) => boolean } }).DevicePhotos;
  if (native?.saveStudy) {
    if (!native.saveStudy(json)) throw Error();
    return '请在系统窗口中选择保存位置。取消后可重新导出。';
  }
  const link = document.createElement('a');
  link.download = 'WordQuest-study.json';
  link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  document.body.appendChild(link);
  try { link.click(); }
  finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }
  return '请在下载或“文件”中查找 WordQuest-study.json。若未下载，可在此重试。';
}

export function useTrialExport(guardian: () => ReturnType<typeof useGuardianPage>) {
  const passcode=ref(''),repeatPasscode=ref('');
  const exporting = ref(false);
  const exportMessage = ref('');
  const clearExport = () => { passcode.value=repeatPasscode.value=''; exportMessage.value = ''; exporting.value = false; };
  function exportStudy() {
    const page = guardian();
    const profile = page.start();
    if (!profile?.childId || exporting.value) return;
    if (passcode.value.trim().length < 10 || passcode.value !== repeatPasscode.value) {
      exportMessage.value='请设置至少 10 位独立迁移口令，并核对两次输入。';return;
    }
    const secret=passcode.value;
    clearExport();
    exporting.value = true;
    uni.showModal({
      title: '导出当前孩子的学习记录？',
      content: '包含昵称、年级、教材、目标和复习进度。请将口令与文件分开保管，遗忘无法找回。核对迁入成功后及时删除副本。',
      confirmText: '导出',
      cancelText: '取消',
      fail() { if (page.current(profile)) exporting.value = false; },
      async success(answer) {
        if (!page.current(profile)) return;
        try {
          if (!answer.confirm) return;
          const data = await request<Archive>('/children/offline-export',{learningChildId:profile.childId});
          if (!page.current(profile)) return;
          if (!data || data.format !== 'wordquest.review.v1') throw Error();
          const sealed=await sealArchive(data,secret);
          if (!page.current(profile)) return;
          exportMessage.value = data.nickname + ' · ' + data.count + ' 个学过的词。' + saveFile(sealed);
        } catch {
          if (page.current(profile)) exportMessage.value = '无法加密或导出文件。原档案还在，请使用新版应用或安全网页，并检查存储空间。';
        } finally {
          if (page.current(profile)) exporting.value = false;
        }
      },
    });
  }
  return { passcode, repeatPasscode, exporting, exportMessage, exportStudy, clearExport };
}
