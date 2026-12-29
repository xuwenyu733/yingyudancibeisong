import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const source = fileURLToPath(new URL('../backend-English/src/', import.meta.url));
const read = name => JSON.parse(readFileSync(join(source, 'data', name), 'utf8'));
const sense = (spelling, gloss) => spelling + '\0' + gloss;
const tokens = str => str.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-zà-ü0-9'-]+/g, ' ').trim();

// A pattern such as “put oneself in someone's shoes” uses real pronouns
// in context. Its fixed words should still occur, in the correct order.
export function includesSenseLabel(word, en) {
  const slots = /(?:\b(?:someone's|one's|someone|oneself|something|doing something|doing|to do something)\b|…)/i;
  if (word === 'be supposed to') return /\b(?:am|are|is|was|were|be) supposed to\b/i.test(en);
  const parts = word.includes(' ') ? word.split(slots) : [word];
  let rest = ' ' + tokens(en) + ' ';
  for (const part of parts.map(tokens).filter(Boolean)) {
    const start = rest.indexOf(' ' + part + ' ');
    if (start < 0) return false;
    rest = rest.slice(start + part.length + 1);
  }
  return true;
}

export function checkLearningAssets() {
  const expected = new Map();
  for (const book of read('pep-v1.json')) for (const { words } of book.units) {
    for (const [spelling, gloss, , example] of words) {
      const key = sense(spelling, gloss);
      if (example && expected.get(key)) assert.equal(expected.get(key), example, key);
      expected.set(key, example || expected.get(key));
    }
  }
  const rows = read('pep-scenes-v1.json'), clips = new Set(), errors = [];
  for (const [word, gloss, en, zh, hash, speech] of rows) {
    const key = sense(word, gloss);
    assert.ok(expected.has(key), 'Unknown or duplicate: ' + key);
    if (expected.get(key)) assert.equal(en, expected.get(key), 'Existing example: ' + key);
    expected.delete(key);
    if (!/^[A-Z].*[.!?]$/.test(en) || !/[\u4e00-\u9fff].*[。？！]$/.test(zh) ||
      /[<>\r\n]/.test(en + zh) || !includesSenseLabel(word, en)) errors.push([word, en]);
    assert.match(hash, /^[a-f0-9]{24}$/, key);
    assert.match(speech, /^[a-f0-9]{24}$/, key);
    assert.notEqual(speech, hash, 'Sentence must differ from the word: ' + key);
    clips.add(hash);
    clips.add(speech);
  }
  assert.deepEqual(errors, []);
  assert.equal(expected.size, 0, 'Incomplete word bank');
  const lessonIds = new Set();
  for (const [id, word, gloss, example, clip, sentence] of read('lesson-speech-v1.json')) {
    assert.ok(id && word && gloss && example && !lessonIds.has(id), id);
    lessonIds.add(id);
    assert.match(clip, /^[a-f0-9]{24}$/, id);
    assert.match(sentence, /^[a-f0-9]{24}$/, id);
    clips.add(clip);
    clips.add(sentence);
  }
  const dir = join(source, 'pronunciation', 'media');
  const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
  const files = readdirSync(dir).filter(file => file.endsWith('.mp3'));
  assert.deepEqual(files.sort(), Object.keys(index).map(key => key + '.mp3').sort());
  const found = new Set();
  for (const [key, items] of Object.entries(index)) {
    assert.match(key, /^[ws][0-4][0-9a-f]$/);
    const bundle = readFileSync(join(dir, key + '.mp3'));
    let offset = 0;
    for (const [hash, start, size] of items) {
      assert.ok(clips.has(hash) && !found.has(hash), hash);
      found.add(hash);
      assert.equal(start, offset);
      offset += size;
      const data = bundle.subarray(start, offset);
      assert.equal(data.length, size);
      assert.equal(createHash('sha256').update(data).digest('hex').slice(0, 24), hash);
      // This corpus is MPEG-2 Layer III, 24 kHz mono, CBR 40 kbps. A complete
      // frame is 120 bytes. Detect truncated tails and corrupt headers.
      assert.ok(data.length >= 1800 && data.length <= 64000, hash);
      assert.equal(data.length % 120, 0, hash);
      for (let at = 0; at < data.length; at += 120) {
        assert.equal(data.readUInt16BE(at), 0xfff3, hash);
        assert.equal(data[at + 2] & 0xfe, 0x54, hash);
        assert.equal(data[at + 3] & 0xc0, 0xc0, hash);
      }
    }
    assert.equal(offset, bundle.length);
  }
  assert.equal(found.size, clips.size);
  return { senses: rows.length, clips: clips.size };
}
