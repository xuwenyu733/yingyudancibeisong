import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import uniCli from '@dcloudio/uni-cli-shared';
import { loadEnv } from 'vite';

const authorityAndPath = /^https:\/\/([a-z0-9.:-]+)(\/[a-z0-9_./~-]*)?$/i;
const domainLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const reservedHost = /(?:^|\.)(?:localhost|local|test|invalid|example|home\.arpa|example\.(?:com|net|org))$/;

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

export function appReleaseProblems(env, manifest) {
  const problems = [];
  if (!isReleaseEndpoint(env.VITE_API_BASE, /^\/(?:[A-Za-z0-9_.~-]+\/)*api$/)) {
    problems.push('VITE_API_BASE 需要配置可供手机访问、以 /api 结尾的正式 HTTPS 接口地址');
  }
  if (!isReleaseEndpoint(env.VITE_ROOM_API_BASE, /^\/$/)) {
    problems.push('VITE_ROOM_API_BASE 需要配置可供手机访问的正式 HTTPS 站点地址');
  }
  if (typeof manifest.appid !== 'string' || !/^__UNI__[A-F0-9]{7,}$/i.test(manifest.appid)) {
    problems.push('manifest.json 缺少已注册的 DCloud 应用 ID');
  }
  return problems;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const env = loadEnv('production', root, 'VITE_');
  const manifestUrl = new URL('../src/manifest.json', import.meta.url);
  const manifest = uniCli.parseJson(await readFile(manifestUrl, 'utf8'), true);
  const problems = appReleaseProblems(env, manifest);
  if (problems.length) {
    for (const problem of problems) console.error(problem);
    process.exitCode = 1;
  } else {
    console.log('App 正式环境构建配置检查通过。');
  }
}
