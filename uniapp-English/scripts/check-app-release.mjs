import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import uniCli from '@dcloudio/uni-cli-shared';
import { loadEnv } from 'vite';

const authorityAndPath = /^https:\/\/([a-z0-9.:-]+)(\/[a-z0-9_./~-]*)?$/i;
const domainLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const reservedHost = /(?:^|\.)(?:localhost|local|internal|test|invalid|example|home\.arpa|example\.(?:com|net|org))$/;

function isReleaseEndpoint(raw, pathPattern) {
  if (typeof raw !== 'string') return false;
  const syntax = authorityAndPath.exec(raw);
  if (!syntax || syntax[0] !== raw) return false;
  try {
    const address = new URL(raw);
    const host = address.hostname;
    const labels = host.split('.');
    return labels.length > 1 && labels.every(label => domainLabel.test(label)) &&
      !isIP(host) && !reservedHost.test(host) && address.port !== '0' &&
      address.pathname === (syntax[2] || '/') && pathPattern.test(address.pathname);
  } catch {
    return false;
  }
}

// Keep the local trial commands usable. These checks are only invoked by
// explicit release builds. Never echo values from environment files.
export function clientReleaseProblems(target, env, manifest = {}) {
  if (!['pc','h5','app','mp-weixin'].includes(target)) return ['未识别的客户端'];
  const problems = [];
  if (env.VITE_PAIRED_LAN === '1') problems.push('家庭局域网联调配置不能用于正式发布');
  if (!isReleaseEndpoint(env.VITE_API_BASE, /^\/(?:[A-Za-z0-9_.~-]+\/)*api$/)) {
    problems.push('VITE_API_BASE 需要配置可供手机访问、以 /api 结尾的正式 HTTPS 接口地址');
  }
  if (target !== 'app' && !isReleaseEndpoint(env.VITE_ROOM_URL, /^\/[a-z0-9_./~-]*$/i)) {
    problems.push('VITE_ROOM_URL 需要配置正式 HTTPS 小屋入口');
  }
  if ((target === 'app' || env.VITE_ROOM_API_BASE) && !isReleaseEndpoint(env.VITE_ROOM_API_BASE, /^\/$/)) {
    problems.push('VITE_ROOM_API_BASE 需要配置可供手机访问的正式 HTTPS 站点地址');
  }
  if ((target === 'h5' || target === 'pc') && env.WQ_LOCAL_VOICE_PORT) {
    problems.push('正式网页不能使用本机试玩录音服务，请取消 WQ_LOCAL_VOICE_PORT');
  }
  if (target==='app' || target==='mp-weixin') {
    if(typeof manifest.versionName!=='string' || !/^\d+\.\d+\.\d+$/.test(manifest.versionName) ||
      !/^[1-9]\d*$/.test(String(manifest.versionCode)) || !Number.isSafeInteger(Number(manifest.versionCode))) {
      problems.push('manifest.json 需要三段版本名和正整数版本号');
    } else if(env.WQ_PREVIOUS_VERSION_CODE &&
      (!/^[1-9]\d*$/.test(env.WQ_PREVIOUS_VERSION_CODE) || Number(manifest.versionCode)<=Number(env.WQ_PREVIOUS_VERSION_CODE))) {
      problems.push('本次版本号必须大于上个发布版本');
    }
  }
  if (target === 'app' && (typeof manifest.appid !== 'string' || !/^__UNI__[A-F0-9]{7,}$/i.test(manifest.appid))) {
    problems.push('manifest.json 缺少已注册的 DCloud 应用 ID');
  }
  if (target === 'mp-weixin') {
    const id = manifest['mp-weixin']?.appid;
    if (typeof id !== 'string' || !/^wx[a-f0-9]{16}$/i.test(id)) problems.push('manifest.json 需要微信小程序的正式应用 ID');
    for (const key of ['VITE_ROOM_URL','VITE_ROOM_API_BASE']) {
      if (isReleaseEndpoint(env[key], /^\//) && new URL(env[key]).port) {
        problems.push(key + ' 需要使用小程序小屋支持的 HTTPS 端口 443');
      }
    }
  }
  return problems;
}

export function appReleaseProblems(env, manifest) {
  return clientReleaseProblems('app', env, manifest);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const target = process.argv[2] || 'app';
  const targets = target === 'all' ? ['pc','h5','app','mp-weixin'] : [target];
  for (const client of targets) {
    const base = client === 'pc' ? '../../frontend-English/' : '../';
    const env = loadEnv('production', fileURLToPath(new URL(base, import.meta.url)), ['VITE_', 'WQ_LOCAL_VOICE_PORT','WQ_PREVIOUS_VERSION_CODE']);
    const manifest = client === 'pc' || client === 'h5' ? {} :
      uniCli.parseJson(await readFile(new URL('../src/manifest.json', import.meta.url), 'utf8'), true);
    const problems = clientReleaseProblems(client, env, manifest);
    if (problems.length) {
      for (const problem of problems) console.error('[' + client + '] ' + problem);
      process.exitCode = 1;
    } else console.log('[' + client + '] 正式构建参数检查通过。域名备案、签名和实机访问仍需另验。');
  }
}
