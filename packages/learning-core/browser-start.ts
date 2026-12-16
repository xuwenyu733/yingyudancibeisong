// Check access before loading Vue or the platform runtime. Some embedded
// browsers throw on reading localStorage itself. A full store that can still
// read existing drafts must be allowed through.
export async function launchWeb(start: () => Promise<unknown>) {
  const app = document.getElementById('app');
  if (!app) return;
  const help = (title: string, message: string) => {
    const card = document.createElement('section');
    card.setAttribute('role', 'alert');
    card.style.cssText = 'box-sizing:border-box;width:min(92vw,460px);margin:12vh auto;padding:24px;line-height:1.65;font:16px/1.65 system-ui,sans-serif;color:#193e38;background:#f2faf6;border:1px solid #c9e6dc;border-radius:22px';
    const heading = document.createElement('h1');
    heading.style.cssText = 'font-size:22px;line-height:1.4;margin:0 0 12px';
    heading.textContent = title;
    const body = document.createElement('p');
    body.textContent = message;
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.style.cssText = 'display:block;width:100%;min-height:46px;background:#08785e;color:#fff;font:inherit;font-weight:bold;border:none;border-radius:14px;margin:18px 0 0';
    retry.textContent = '重新打开';
    retry.onclick = () => window.location.reload();
    card.append(heading,body,retry);
    app.replaceChildren(card);
  };
  try {
    window.localStorage.getItem('wq_token');
  } catch {
    help('暂时无法读取学习进度','请允许这个网站在本机保存数据，再重新打开。之前用过这台设备的话，请保留浏览器里的原有数据。');
    return;
  }
  try { await start(); }
  catch {
    help('学习页没加载完整','请检查网络，连上后重新打开。使用家庭联机版时，请确认电脑已启动，手机和电脑连着同一个网络。');
  }
}
