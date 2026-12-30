import type { Textbook } from '../contracts/api';
import type { VoiceStatus } from './browser-audio';

export function voicePackLabel(status?: VoiceStatus, playbackFailed = false) {
  if (!status) return '';
  const count = status.saved + ' / ' + status.total;
  if(status.unbundled && status.state!=='loading')return '已准备 '+status.saved+' 段录音，另有 '+status.unbundled+' 个词暂无离线词音。';
  switch (status.state) {
    case 'loading': return status.saved?'录音准备中 · '+count:'正在准备本组录音…';
    case 'ready': return (playbackFailed ? '本组录音已保存' : '本组录音可离线听') + ' · ' + status.saved + ' 段';
    case 'offline': return status.saved ? '已缓存 ' + count + ' 段，联网后可补齐' :
      '还没存好录音，可以试试播放，或联网后补齐';
    case 'manual': return '未连接 Wi-Fi，可用流量准备录音';
    case 'limited': return '已开省流或网络较慢，可手动准备录音';
    case 'full': return '空间不足，已存 ' + count + ' 段，腾出空间后可重试';
    case 'unsupported': return '当前设备无法预存录音，可联网听';
    default: return '已存 ' + count + ' 段录音，可点「补齐录音」重试';
  }
}

export function canRetryVoicePack(status?: VoiceStatus) {
  return !!status && !(status.unbundled && !status.missing?.length) && ['partial', 'limited', 'manual', 'full'].includes(status.state);
}

type Book = Pick<Textbook, 'id' | 'name'> & Partial<Pick<Textbook, 'publisher' | 'volume' | 'grade'>>;

// Theme lessons have their own shelf. Keep an explicitly selected old theme
// visible to its family, and let saved history stay available for review.
export function isStudyBook(book: Pick<Textbook, 'id'>, current?: string | null) {
  return !book.id.startsWith('demo-') && (!book.id.startsWith('original-') || book.id === current);
}

// One rough, bounded estimate for the group actually behind the primary action.
export function studyMinutes(size: number,focus?:string, difficulty?:number) {
  const effort = focus==='writeSkill'||focus==='unitTest'||focus==='dictation'||focus==='rewrite'?1.8:focus==='tiles'||focus==='buildSkill'||focus==='useSkill'?1.4:1
  const units = Math.max(1,size)*effort*(difficulty&&difficulty===1?1.2:1)
  const min = Math.max(1, Math.ceil(units * 0.25));
  return min + '–' + Math.max(min + 1, Math.ceil(units * 0.5)) + ' 分钟';
}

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
  if (sampleName(book)) return '旧词书 · 可复习';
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

const digits='零一二三四五六七八九';
function unitNumber(value:string){
  const number=value.normalize('NFKC').toLowerCase().replace(/\s/g,'')
    .match(/^(?:unit|第)?([1-9]\d?|[一二三四五六七八九]|[一二三四五六七八九]?十[一二三四五六七八九]?)(?:单元)?$/)?.[1];
  if(!number)return;
  if(/^[0-9]/.test(number))return Number(number);
  if(!number.includes('十'))return digits.indexOf(number);
  const [tens,ones]=number.split('十');
  return (tens?digits.indexOf(tens):1)*10+(ones?digits.indexOf(ones):0);
}

export function matchesUnit(title:string,query:string){
  const target=unitNumber(query);
  if(target){
    const prefix=title.normalize('NFKC').trim().match(/^(?:unit\s*\d+|(?:第\s*)?[0-9一二三四五六七八九十\s]+单元)/i)?.[0];
    if(prefix)return unitNumber(prefix)===target;
  }
  const simplify=(text:string)=>text.normalize('NFKC').replace(/\s+/g,'').toLowerCase();
  return simplify(title).includes(simplify(query));
}

export function matchesBook(book: Textbook, query: string) {
  const q = query.normalize('NFKC').replace(/\s+/g,'').toLowerCase();
  const grade=q.match(/^([1-9一二三四五六七八九])(?:年级)?(上|下)册?$/);
  if(grade)return book.grade===(Number(grade[1])||digits.indexOf(grade[1])) &&
    (book.volume||book.name).includes(grade[2]!);
  return !q || [book.name, book.publisher, book.volume, bookLabel(book)]
    .some(text => text?.normalize('NFKC').replace(/\s+/g,'').toLowerCase().includes(q)) ||
    book.units.some(unit=>matchesUnit(unit.title,q));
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
