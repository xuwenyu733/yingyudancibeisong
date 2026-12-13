// Run only after changing the editorial audio. The supplied directory must
// contain the complete set of content-addressed MP3s, flat or sharded.
// Consumers never download the whole set. A change touches one small bundle.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const argument = process.argv.find(item => item.startsWith('--source='));
if (!argument?.slice(9)) throw new Error('Pass --source=path/to/verified-voice-clips');
const source = resolve(argument.slice(9));
const root = fileURLToPath(new URL('../backend-English/src/', import.meta.url));
const scenes = JSON.parse(readFileSync(join(root, 'data/pep-scenes-v1.json'), 'utf8'));
const target = join(root, 'pronunciation/media');
const clips = new Map();
const blocks = new Map();
for (const [,,,, word, sentence] of scenes) {
  for (const [kind, hash] of [['w', word], ['s', sentence]]) {
    if (!hash && kind === 's') continue;
    if (!/^[0-9a-f]{24}$/.test(hash)) throw new Error('Invalid clip reference');
    if (!clips.has(hash)) clips.set(hash, kind);
  }
}
for (const hash of [...clips.keys()].sort()) {
  const filename = hash + '.mp3';
  const path = existsSync(join(source, filename)) ? join(source, filename) : join(source, hash.slice(0, 2), filename);
  const bytes = readFileSync(path);
  if (createHash('sha256').update(bytes).digest('hex').slice(0, 24) !== hash ||
      bytes.length < 1800 || bytes.length > 64000 || bytes.length % 120 !== 0) {
    throw new Error('Invalid audio for ' + hash);
  }
  const block = clips.get(hash) + (parseInt(hash.slice(0, 2), 16) % 64).toString(16).padStart(2, '0');
  if (!blocks.has(block)) blocks.set(block, { chunks: [], length: 0, index: [] });
  const current = blocks.get(block);
  current.index.push([hash, current.length, bytes.length]);
  current.chunks.push(bytes);
  current.length += bytes.length;
}

mkdirSync(target, { recursive: true });
const index = {};
for (const block of [...blocks.keys()].sort()) {
  const { chunks, index: rows } = blocks.get(block);
  const file = join(target, block + '.mp3');
  const body = Buffer.concat(chunks);
  if (!existsSync(file) || !readFileSync(file).equals(body)) writeFileSync(file, body);
  index[block] = rows;
}
writeFileSync(join(target, 'index.json'), JSON.stringify(index, null, 1)
  .replace(/\[\s*("[0-9a-f]{24}"),\s*(\d+),\s*(\d+)\s*\]/g, '[$1,$2,$3]') + '\n');
console.log({ clips: clips.size, bundles: blocks.size });
