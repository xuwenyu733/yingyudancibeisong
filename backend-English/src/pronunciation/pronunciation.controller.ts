import {
  Logger,
  Controller,
  Get,
  NotFoundException,
  Param,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Response } from 'express';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { basename, join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { publishedPronunciation } from '../common/word';
import bundles from './media/index.json';

type Segment = { file: string; offset: number; length: number };
const clips = new Map<string, Segment>();
for (const [name, rows] of Object.entries(bundles)) {
  if (!/^[ws][0-4][a-f0-9]$/.test(name)) throw new Error('Invalid pronunciation bundle');
  const file = join(__dirname, 'media', name + '.mp3');
  for (const [id, offset, length] of rows) {
    if (
      typeof id !== 'string' ||
      typeof offset !== 'number' ||
      typeof length !== 'number' ||
      !Number.isInteger(offset) ||
      !Number.isInteger(length) ||
      offset < 0 ||
      length < 1 ||
      length > 64000 ||
      clips.has(id)
    )
      throw new Error('Invalid pronunciation index');
    clips.set(id, { file, offset, length });
  }
}

// Content-addressed audio never changes in place. Coalesce WebKit range
// probes and full downloads; evict failed reads immediately.
const recent = new Map<string, Promise<Buffer>>();
function readClip(id: string, segment: Segment) {
  const cached = recent.get(id);
  if (cached) {
    recent.delete(id);
    recent.set(id, cached);
    return cached;
  }
  const pending = readVerified(id, segment).catch((error) => {
    if (recent.get(id) === pending) recent.delete(id);
    throw error;
  });
  recent.set(id, pending);
  // No clip can exceed 64,000 bytes, so at most 4 MiB retained.
  while (recent.size > 64) recent.delete(recent.keys().next().value as string);
  return pending;
}
const errors = new Map<string, number>();
async function readVerified(id: string, segment: Segment) {
  const { file, offset, length } = segment;
  try {
    // Read one short clip only. The file name and physical boundaries always
    // come from the build index. HTTP offsets are relative to this buffer.
    const data = await buffer(createReadStream(file, { start: offset, end: offset + length - 1 }));
    if (data.length === length && createHash('sha256').update(data).digest('hex').slice(0, 24) === id)
      return data;
    throw Error('mismatched');
  } catch (error) {
    const reason =
      (error as NodeJS.ErrnoException).code === 'ENOENT'
        ? 'missing'
        : (error as Error).message === 'mismatched'
          ? 'integrity'
          : 'unreadable';
    const block = basename(file);
    const key = block + '-' + reason;
    const count = (errors.get(key) ?? 0) + 1;
    errors.set(key, count);
    if (count === 1 || count % 100 === 0) Logger.warn({ block, reason, count }, 'Pronunciation');
  }
  throw new ServiceUnavailableException('这条发音暂时无法播放');
}

@Controller('pronunciation')
export class PronunciationController {
  @Get(':clip.mp3')
  async play(@Param('clip') clip: string, @Res() res: Response) {
    const segment = clips.get(clip);
    if (!segment || !publishedPronunciation(clip)) throw new NotFoundException('没有找到这条发音');
    const data = await readClip(clip, segment);
    const etag = '"' + clip + '"';
    res.set('Accept-Ranges', 'bytes');
    res.set('X-Content-Type-Options', 'nosniff');
    const { req } = res;
    const ifRange = req.get('If-Range');
    // MP3 players (notably WebKit) probe bytes 0-1 first. Ignore an
    // unsupported multi-range or a stale validator and send the whole clip.
    const range =
      req.method === 'GET' &&
      (!ifRange || ifRange === etag) &&
      /^bytes=\d*-\d*$/i.test(req.get('Range') || '')
        ? req.range(data.length)
        : undefined;
    if (range === -1) {
      res
        .status(416)
        .set('Content-Range', 'bytes */' + data.length)
        .end();
      return;
    }
    res.type('audio/mpeg').set('ETag', etag).set('Cache-Control', 'public, max-age=31536000, immutable');
    if (Array.isArray(range) && range.length === 1) {
      const { start, end } = range[0];
      res
        .status(206)
        .set('Content-Range', 'bytes ' + start + '-' + end + '/' + data.length)
        .send(data.subarray(start, end + 1));
      return;
    }
    res.send(data);
  }
}
