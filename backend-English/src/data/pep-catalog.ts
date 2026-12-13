import catalog from './pep-v1.json';
import { schoolPhonetic } from './pep-phonetics';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { Textbook, Unit, Word } from '../domain/types';

// Only the server needs the full book contents. Each word tuple is
// [spelling, Chinese sense for this unit, phonetic, optional example].
// Released positions are immutable. A reordered edition gets another book id.
export const pepBooks: Textbook[] = [];
export const pepUnits: Unit[] = [];
export const pepWords: Word[] = [];
const order = new Map<string, number>();
const pad = (n: number, places: number) => String(n).padStart(places, '0');

for (const { units, ...book } of catalog) {
  order.set(book.id, order.size);
  pepBooks.push({ ...book, publisher: book.name.split(' · ')[0] });
  units.forEach(({ title, words }, i) => {
    const id = book.id + '-u' + pad(i + 1, 2);
    pepUnits.push({ id, textbookId: book.id, title, order: i + 1, free: true });
    words.forEach(([spelling, meaning, phonetic, example = ''], j) => {
      pepWords.push({ id: id + '-w' + pad(j + 1, 3), unitId: id, spelling, meaning,
        phonetic: schoolPhonetic(spelling, phonetic), example });
    });
  });
}

export function bySyllabus(a: Textbook, b: Textbook) {
  return a.grade - b.grade || (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size) ||
    a.id.localeCompare(b.id);
}

export function isLegacyDemo(id: string) {
  return /^demo-g[1-9][ab]$/.test(id);
}

// Project the new default without rewriting a family's stored book, past
// attempts, review deadlines or in-flight sessions. A later choice always wins.
export function currentCatalogId(id: string | null) {
  if (!id || !isLegacyDemo(id)) return id;
  const volume = id.endsWith('b') ? '下册' : '上册';
  return pepBooks.find(book => book.grade === Number(id[6]) && book.volume === volume)?.id ?? id;
}

async function insertMissing<T extends { id: string }>(items: T[], have: { id: string }[],
  insert: (data: T[]) => Promise<Prisma.BatchPayload>) {
  const known = new Set(have.map(item => item.id));
  const missing = items.filter(item => !known.has(item.id));
  // Bound SQLite parameters even with the older 999-variable limit.
  for (let start = 0; start < missing.length; start += 120) {
    await insert(missing.slice(start, start + 120));
  }
}

export async function installPepCatalog(prisma: PrismaService) {
  // Install one atomic, idempotent batch. Never undo an editor's correction
  // or reactivate a word retired from a previous version of the local catalog.
  const ids = { where: { id: { startsWith: 'pep-g' } }, select: { id: true } } as const;
  await prisma.$transaction(async tx => {
    await insertMissing(pepBooks, await tx.textbook.findMany(ids), data => tx.textbook.createMany({ data }));
    await insertMissing(pepUnits, await tx.unit.findMany(ids), data => tx.unit.createMany({ data }));
    await insertMissing(pepWords, await tx.word.findMany(ids), data => tx.word.createMany({ data }));
  }, { timeout: 30000 });
}
