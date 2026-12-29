// Review only. Do not change a recording based on these indicators alone.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const dir = fileURLToPath(new URL('../backend-English/src/', import.meta.url));
const json = (name) => JSON.parse(readFileSync(join(dir, name), 'utf8'));
const destination = process.argv[2];
if (!destination) throw Error('请提供新报告文件名，不覆盖旧报告。');
const library = json('pronunciation/media/index.json'),
  clips = new Map(),
  peaks = [];
for (const [name, segments] of Object.entries(library)) {
  if (!/^[ws][0-4][a-f0-9]$/.test(name)) throw Error('未知音频分块');
  const file = join(dir, 'pronunciation/media', name + '.mp3');
  const data = readFileSync(file);
  const decoded = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', 'pipe:1'], {
    maxBuffer: 96 * 1024 * 1024,
    windowsHide: true,
  });
  if (decoded.status !== 0) throw Error('请检查 FFmpeg 和音频分块 ' + name);
  const sample = new Float32Array(
    decoded.stdout.buffer,
    decoded.stdout.byteOffset,
    decoded.stdout.length / 4,
  );
  if (sample.length !== segments.reduce((sum, [, , len]) => sum + (len / 120) * 576, 0))
    throw Error('录音长度不一致 ' + name);
  for (const [id, offset, bytes] of segments) {
    if (!Number.isSafeInteger(bytes) || !Number.isSafeInteger(offset) || offset < 0 || bytes < 120 ||
        offset % 120 || bytes % 120 || offset + bytes > data.length || clips.has(id) ||
        createHash('sha256').update(data.subarray(offset,offset+bytes)).digest('hex').slice(0,24) !== id)
      throw Error('录音索引与文件不一致 '+name);
    let peak = 0,
      fullScaleSamples = 0,
      energy = 0,
      active = 0,
      frames = 0;
    for (let at = (offset / 120) * 576; at < ((offset + bytes) / 120) * 576; at += 144) {
      let e = 0;
      for (let j = at; j < at + 144; j++) {
        if (!Number.isFinite(sample[j])) throw Error('录音采样无效 '+name);
        peak = Math.max(peak, Math.abs(sample[j]));
        if (Math.abs(sample[j]) >= 1) fullScaleSamples++;
        e += sample[j] ** 2;
      }
      if (e / 144 > 0.005 ** 2) {
        active += e;
        frames++;
      }
      energy += e;
    }
    const metrics = {
      id,
      peak,
      fullScaleSamples,
      activeMs: frames * 6,
      activeRms: frames ? Math.sqrt(active / (144 * frames)) : 0,
      fullRms: Math.sqrt(energy / ((bytes / 120) * 576)),
    };
    clips.set(id, metrics);
    if (peak >= 1 || !frames) peaks.push(metrics);
  }
}
const pairs = [],
  missing = [];
for (const [word, meaning, , , one, two] of json('data/pep-scenes-v1.json')) {
  if (!clips.has(one) || !clips.has(two)) {
    missing.push(word);
    continue;
  }
  const left = clips.get(one),
    right = clips.get(two);
  const ratio = left.activeRms / right.activeRms;
  const fullRatio = left.fullRms / right.fullRms;
  if (ratio > 2 || ratio < 0.5 || fullRatio > 2 || fullRatio < 0.5 || left.peak >= 1 || right.peak >= 1)
    pairs.push({
      word,
      meaning,
      one,
      two,
      peakWord: left.peak,
      peakExample: right.peak,
      activeWordMs: left.activeMs,
      activeExampleMs: right.activeMs,
      ratio,
      fullRatio,
      activeDifferenceDb: 20 * Math.log10(ratio),
      requiresListening: true,
    });
}
const overview = {
  clips: clips.size,
  silent: [...clips.values()].filter((x) => !x.activeMs).length,
  peaks: peaks.length,
  full: pairs.filter((p) => p.fullRatio > 2 || p.fullRatio < 0.5).length,
  active: pairs.filter((p) => p.ratio > 2 || p.ratio < 0.5).length,
};
const sourceId = createHash('sha256').update(JSON.stringify([...clips.keys()].sort())).digest('hex');
writeFileSync(destination, JSON.stringify({ format:'wordquest-audio-check-v2',sourceId,overview,peaks,pairs,missing }, null, 2), { flag: 'wx' });
console.log(overview);
if (overview.silent || missing.length) process.exitCode = 1;
