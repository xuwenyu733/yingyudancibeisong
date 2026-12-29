// Use the current, verified library with --installed or a complete source of
// individual MP3s with --source=DIR. Always create a new directory, never patch
// the live bundle set in place. --install is an explicit separate operation.
import { createHash } from 'node:crypto';
import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
} from 'node:fs';
import { resolve, join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
const get = (name) => process.argv.find((x) => x.startsWith('--' + name + '='))?.slice(name.length + 3);
const root = fileURLToPath(new URL('../backend-English/src/', import.meta.url));
const live = join(root, 'pronunciation/media');
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const source = get('source'),
  installed = process.argv.includes('--installed');
const install = process.argv.includes('--install');
if (Boolean(source) === installed || (install && get('out')))
  throw Error('请选择 --source=目录 或 --installed。用 --out=新目录 试打包，或用 --install 切换。');
const out = resolve(get('out') || join(root, '../dist-audio-' + Date.now()));
if (!install && existsSync(out)) throw Error('目标目录已存在，请提供空白的新路径。');
const entries = new Map(),
  blocks = new Map(),
  prior = new Map();
const old = existsSync(join(live, 'index.json')) ? json(join(live, 'index.json')) : {};
for (const [name, rows] of Object.entries(old)) {
  if (!/^[ws][0-4][a-f0-9]$/.test(name)) throw Error('分块编号异常');
  const bytes = installed ? readFileSync(join(live, name + '.mp3')) : null;
  for (const [hash, start, length] of rows)
    prior.set(hash, { name, bytes: bytes?.subarray(start, start + length) });
}
for (const name of ['pep-scenes-v1', 'lesson-speech-v1']) {
  for (const [, , , , word, sentence] of json(join(root, 'data', name + '.json'))) {
    for (const [kind, hash] of [
      ['w', word],
      ['s', sentence],
    ]) {
      if (!/^[0-9a-f]{24}$/.test(hash)) throw Error('无效录音标记');
      if (!entries.has(hash)) entries.set(hash, kind);
    }
  }
}
function verify(bytes, hash) {
  if (
    !bytes ||
    bytes.length < 1800 ||
    bytes.length > 64000 ||
    bytes.length % 120 ||
    createHash('sha256').update(bytes).digest('hex').slice(0, 24) !== hash
  )
    throw Error('缺少或无效的录音 ' + hash);
  for (let i = 0; i < bytes.length; i += 120) {
    if (bytes.readUInt16BE(i) !== 0xfff3 || (bytes[i + 2] & 254) !== 84 || (bytes[i + 3] & 192) !== 192)
      throw Error('音频帧不完整 ' + hash);
  }
}
for (const hash of [...entries.keys()].sort()) {
  const oldClip = prior.get(hash);
  const raw = source && join(source, hash + '.mp3');
  const bytes = installed
    ? oldClip?.bytes
    : readFileSync(existsSync(raw) ? raw : join(source, hash.slice(0, 2), hash + '.mp3'));
  verify(bytes, hash);
  const name =
    oldClip?.name ?? entries.get(hash) + (parseInt(hash.slice(0, 2), 16) % 64).toString(16).padStart(2, '0');
  if (!blocks.has(name)) blocks.set(name, []);
  blocks.get(name).push({ hash, bytes });
}
const target = install ? live : out;
mkdirSync(dirname(target), { recursive: true });
const temp = mkdtempSync(target + '.building-');
const index = {};
for (const name of [...blocks.keys()].sort()) {
  let offset = 0;
  const list = blocks.get(name),
    file = join(temp, name + '.mp3');
  index[name] = list.map(({ hash, bytes }) => {
    const start = offset;
    offset += bytes.length;
    return [hash, start, bytes.length];
  });
  writeFileSync(file, Buffer.concat(list.map((r) => r.bytes)), { flag: 'wx' });
  const test = readFileSync(file);
  for (const [hash, start, length] of index[name]) verify(test.subarray(start, start + length), hash);
}
writeFileSync(
  join(temp, 'index.json'),
  JSON.stringify(index, null, 1).replace(/\[\s*("[0-9a-f]{24}"),\s*(\d+),\s*(\d+)\s*\]/g, '[$1,$2,$3]') +
    '\n',
  { flag: 'wx' },
);
const existing = existsSync(live) ? readdirSync(live) : [];
if (existing.includes('.gitattributes'))
  writeFileSync(join(temp, '.gitattributes'), readFileSync(join(live, '.gitattributes')), { flag: 'wx' });
const unused = existing.filter(
  (f) =>
    f !== '.gitattributes' && f !== 'index.json' && (!f.endsWith('.mp3') || !blocks.has(basename(f, '.mp3'))),
);
const obsolete = [...prior.keys()].filter((k) => !entries.has(k));
const backup = target + '.before-' + Date.now();
const keep = install && existsSync(target);
if (keep) renameSync(target, backup);
try {
  renameSync(temp, target);
} catch (e) {
  if (keep && !existsSync(target)) renameSync(backup, target);
  throw e;
}
console.log({
  clips: entries.size,
  bundles: blocks.size,
  unused,
  obsolete: obsolete.length,
  target,
  previous: keep ? backup : undefined,
});
