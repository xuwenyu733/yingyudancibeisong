import type { Textbook } from '../contracts/api';

type Book = Pick<Textbook, 'id' | 'name'> & Partial<Pick<Textbook, 'publisher' | 'volume' | 'grade'>>;

// Only the built-in sample series is renamed. Preserve titles supplied by teachers.
function sampleName(book: Book) {
  if (!/^demo-g[1-9][ab]$/.test(book.id) || (book.publisher && book.publisher !== '自建示例')) return '';
  const parts = /^演示词库\s*·\s*([一二三四五六七八九]年级)(上|下)册?$/.exec(book.name.trim());
  return parts ? parts[1] + parts[2] + '册' : '';
}

export function bookTitle(book: Book) {
  return sampleName(book) || book.name.trim();
}

export function bookCaption(book: Book, gradeLabel = '') {
  if (sampleName(book)) return '示例词书';
  const title = bookTitle(book);
  const volume = book.volume?.trim() || '';
  const publisher = book.publisher?.trim() || '';
  const grade = title.includes(gradeLabel) ? '' : gradeLabel;
  return [publisher && !title.includes(publisher) ? publisher : '',
    grade + (title.includes(volume) ? '' : volume)].filter(Boolean).join(' · ');
}

export function bookLabel(book: Book) {
  return [bookTitle(book),bookCaption(book)].filter(Boolean).join(' · ');
}

export function matchesBook(book: Textbook, query: string) {
  const q = query.trim().toLowerCase();
  return !q || [book.name, book.publisher, book.volume, bookLabel(book), ...book.units.map(unit => unit.title)]
    .some(text => text?.toLowerCase().includes(q));
}

export function streakMessage(streak: number | undefined) {
  return streak && streak > 0 ? '连续学习 ' + streak + ' 天' : '今天来打卡';
}

export function checkInMessage(checkIn: { done: boolean; streak: number; reward: number; rewardPreview: number }) {
  if (!checkIn.done) return '今天签到可得 ' + checkIn.rewardPreview + ' 积分';
  return '已连续签到 ' + checkIn.streak + ' 天 · 今天获得 ' + checkIn.reward + ' 积分';
}

export function activityHeight(count: number, peak: number) {
  if (!count || count < 0) return '0px';
  return Math.max(4, Math.round(72 * count / Math.max(peak, count))) + 'px';
}
