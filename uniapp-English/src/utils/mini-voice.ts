// WeChat keeps the current group's public, content-addressed recordings only.
// No child identifiers, session tokens, or practice answers go into this folder.
import { sha256 } from 'js-sha256';
import type { VoiceListener } from './browser-audio';

declare const wx: { env: { USER_DATA_PATH: string } };
const clipPattern = /^pronunciation\/([a-f0-9]{24}\.mp3)$/;
const ownFile = /^[a-f0-9]{24}\.mp3$/;
const folder = () => wx.env.USER_DATA_PATH + '/wq-voice-v1';
const limit = 100;
function valid(bytes: unknown, file: string): bytes is ArrayBuffer {
  return bytes instanceof ArrayBuffer && bytes.byteLength >= 1800 && bytes.byteLength <= 64000 &&
    sha256(new Uint8Array(bytes)).slice(0,24) + '.mp3' === file;
}

export function cachedMiniVoice(name?: string) {
  const file = name && clipPattern.exec(name)?.[1];
  if (!file) return '';
  try {
    const path = folder() + '/' + file;
    const data = uni.getFileSystemManager().readFileSync(path);
    return valid(data, file) ? path : '';
  } catch { return ''; }
}

export function prepareMiniVoice(names: string[], base: string, report?: VoiceListener, manual = false) {
  const items = [...new Set(names.filter(name => clipPattern.test(name)))].slice(0,80);
  const total = items.length;
  if (!total) return;
  let saved = 0;
  let stopped = false;
  let timeout = false;
  const tasks = new Set<UniApp.RequestTask>();
  function stopRequests() {
    for (const task of tasks) task.abort();
    tasks.clear();
  }
  const deadline = setTimeout(() => { timeout = true; stopRequests(); }, 20000);
  const stop = () => { stopped = true; clearTimeout(deadline); stopRequests(); };
  function getBytes(name: string) {
    return new Promise<ArrayBuffer | undefined>(resolve => {
      let handle: UniApp.RequestTask | undefined;
      let finished = false;
      handle = uni.request({
        url: base.replace(/\/+$/, '') + '/' + name,
        method: 'GET', responseType: 'arraybuffer', timeout: 6000,
        success: result => resolve(result.statusCode === 200 ? result.data as ArrayBuffer : undefined),
        fail: () => resolve(undefined),
        complete: () => { finished = true; if (handle) tasks.delete(handle); },
      });
      if (!finished) tasks.add(handle);
    });
  }
  async function prepare() {
    const fs = uni.getFileSystemManager();
    const dir = folder();
    let files: string[];
    try { files = fs.readdirSync(dir); }
    catch { fs.mkdirSync(dir,true); files = []; }
    const keep = new Set(items.map(name => name.slice('pronunciation/'.length)));
    const old = files.filter(f => ownFile.test(f) && !keep.has(f));
    const missing: string[] = [];
    for (const name of items) {
      if (files.includes(name.slice('pronunciation/'.length)) && cachedMiniVoice(name)) saved++;
      else missing.push(name);
    }
    if (!missing.length) return 'ready' as const;
    const connection = await new Promise<string>(resolve => uni.getNetworkType({
      success: result => resolve(result.networkType), fail: () => resolve('unknown'),
    }));
    if (stopped || timeout || connection === 'none') return 'offline' as const;
    if (!manual && connection !== 'wifi') return 'manual' as const;
    let full = false;
    let i = 0;
    async function worker() {
      while (!stopped && !timeout && !full && i < missing.length) {
        const name = missing[i++];
        const file = name.slice('pronunciation/'.length);
        const bytes = await getBytes(name);
        if (!stopped && !timeout && !full && valid(bytes,file)) {
          try {
            while (old.length + keep.size > limit) fs.unlinkSync(dir + '/' + old.shift());
            fs.writeFileSync(dir + '/' + file, bytes);
            saved++;
          } catch { full = true; }
        }
      }
    }
    await Promise.all([worker(),worker()]);
    return full ? 'full' as const : saved === total ? 'ready' as const : 'partial' as const;
  }
  report?.({ total, saved, state:'loading' });
  void prepare().then(state => {
    if (!stopped) report?.({total,saved,state});
  }).catch(() => {
    if (!stopped) report?.({total,saved,state:'unsupported'});
  }).finally(() => clearTimeout(deadline));
  return stop;
}
