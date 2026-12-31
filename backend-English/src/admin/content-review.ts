import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { toPublicWord } from '../common/word';

export const spellingKey = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ');
export const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function revision<T extends object>(row: T) {
  const values = Object.entries(row)
    .filter(([k]) => !k.startsWith('_') && !['expectedVersion', 'locked', 'supported'].includes(k))
    .sort(([a], [b]) => a.localeCompare(b, 'en'));
  return { ...row, expectedVersion: digest(values) };
}
export function checkVersion(existing: object | null, expected?: string) {
  if (existing ? revision(existing).expectedVersion !== expected : !!expected)
    throw new BadRequestException('资料已更新或编号已使用。请刷新并核对原内容再编辑。');
}

export function senseKey(row: {spelling: string; meaning: string}) {
  return JSON.stringify([spellingKey(row.spelling),row.meaning.trim().normalize('NFC')]);
}

// A spreadsheet may quote a cell containing a real newline or a tab.
export function parseTable(raw: string) {
  const list: { number: number; cells: string[] }[] = [];
  let cells: string[] = [],
    cell = '',
    quoted = false,
    closed = false,
    line = 1,
    start = 1;
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i] ?? '\n';
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else {
        cell += ch;
        if (ch === '\n') line++;
      }
    } else if (ch === '\t' || ch === '\n') {
      cells.push(cell.trim());
      cell = '';
      closed = false;
      if (ch === '\n') {
        if (cells.some(Boolean)) list.push({ number: start, cells });
        cells = [];
        start = ++line;
      }
    } else if (!closed && !cell && ch === '"') quoted = true;
    else if (closed && ch !== ' ') throw new BadRequestException('第 ' + line + ' 行引号后有多余内容。');
    else cell += ch;
  }
  if (quoted) throw new BadRequestException('第 ' + start + ' 行的引号没有结束。');
  const [first, second] = list[0]?.cells.map((c) => c.toLowerCase()) ?? [];
  if (
    ['单词', '拼写'].includes(first) ||
    (first === 'spelling' && /^(meaning|definition|translation|中文|中文释义|释义)$/.test(second))
  )
    list.shift();
  if (!list.length || list.length > 100) throw new BadRequestException('每次请粘贴 1 至 100 行单词');
  return list;
}
export function validateContent(
  spelling: string,
  meaning: string,
  phonetic: string,
  example: string,
  line = 1,
) {
  // Reject invisible prompts and direction overrides without stripping IPA
  // marks or line breaks inside quoted example cells.
  const invisible = (value: string) => !/[^\s\p{Cf}\p{M}\u2800\u3164\uffa0]/u.test(value);
  const controls = /(?![\t\n\r])[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u;
  if ([spelling, meaning, phonetic, example].some(value => controls.test(value)) ||
      /\p{Cf}/u.test(spelling) || invisible(meaning) || meaning.trim() === '[清空]' ||
      (phonetic.trim() && invisible(phonetic)) || (example.trim() && invisible(example))) {
    throw new BadRequestException('第 ' + line + ' 行有无法显示的内容，请核对拼写、释义和可选字段。');
  }
  if (
    !/[a-z]/i.test(spelling) ||
    spelling.length > 80 ||
    !meaning.trim() ||
    meaning.length > 200 ||
    phonetic.length > 80 ||
    example.length > 300
  )
    throw new BadRequestException(
      '第 ' + line + ' 行需有可拼写的英文与释义。四列上限分别为 80、200、80、300 字。',
    );
}
export function mediaPreview(word: Parameters<typeof toPublicWord>[0]) {
  const published = toPublicWord(word);
  const norm = (s: string) =>
    ' ' +
    s
      .toLowerCase()
      .replace(/[’‘]/g, "'")
      .replace(/[^a-z0-9'-]+/g, ' ')
      .trim() +
    ' ';
  return {
    audio: published.audioUrl?.startsWith('pronunciation/') ? published.audioUrl : '',
    exampleAudio: published.exampleAudioUrl || '',
    translation: published.exampleZh || '',
    checkSentence:
      !!published.example && !published.exampleForm && !norm(published.example).includes(norm(word.spelling)),
  };
}
