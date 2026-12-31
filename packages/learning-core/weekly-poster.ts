import type { WeeklyReport } from '../contracts/api';

/** The service keeps revised snapshots out of direct practice. A revision
 * does not mean that the publisher withdrew the word. */
export function weeklyWordNote(word:WeeklyReport['wrongTop'][number]) {
  if(word.revised) return '（内容已修订，显示作答时的版本）';
  if(word.retired) return '（历史词条，暂不可练）';
  return word.legacyMeaning ? '（旧记录，显示当前词义）' : '';
}

export interface PosterPayload {
  title: string;
  report: WeeklyReport;
  familyOnly?: boolean;
}

/** Only explicit permission errors should send a parent to system settings. */
export function posterSaveFailure(reason: unknown) {
  const error=reason as { errMsg?:string; message?:string } | undefined;
  const text=String(error?.errMsg || error?.message || reason || '');
  if(/cancel|取消/i.test(text))return 'cancel';
  if(/quota|space|full|ENOSPC|磁盘|空间/i.test(text))return 'space';
  if(/not found|no such file|ENOENT|不存在|找不到文件/i.test(text))return 'file';
  if(/auth(?:oriz\w*)?\s*(?:deny|denied|fail)|not authorized|permission|拒绝授权|无权限|没有权限/i.test(text))return 'permission';
  return 'other';
}

export function weeklyAccuracy(report: Pick<WeeklyReport, 'studiedCount' | 'accuracy'> | null) {
  return report && report.studiedCount > 0 && Number.isFinite(report.accuracy) && report.accuracy>=0 && report.accuracy<=100 ? report.accuracy + '%' : '—';
}

// The browser and uni-app expose different canvas style setters. Everything else,
// especially the available space for each column, belongs to one layout.
interface PosterCanvas {
  ink(color: string): void;
  font(size: number, strong: boolean): void;
  width(text: string): number;
  text(value: string, x: number, y: number): void;
  shape: {
    beginPath(): void;
    moveTo(x: number, y: number): void;
    arcTo(x1: number, y1: number, x2: number, y2: number, r: number): void;
    closePath(): void;
    fill(): void;
    fillRect(x: number, y: number, width: number, height: number): void;
  };
}

export function paintWeeklyPoster(pen: PosterCanvas, { title, report, familyOnly = false }: PosterPayload) {
  const ctx = pen.shape;
  const ink = '#143F3A', green = '#08725A', muted = '#466760';
  function box(x: number, y: number, w: number, h: number, color: string, corner = 0) {
    if (h <= 0 || w <= 0) return;
    pen.ink(color);
    const r = Math.min(corner, h / 2, w / 2);
    if (!r) return ctx.fillRect(x, y, w, h);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.fill();
  }
  function label(
    raw: string, x: number, y: number, size: number, color: string, space: number,
    align: 'left' | 'center' | 'right' = 'left', strong = false,
  ) {
    const value = raw.replace(/\s+/g, ' ').trim();
    if (!value) return;
    pen.ink(color);
    pen.font(size, strong);
    function measure(text: string) {
      const w = pen.width(text);
      // Some native canvas implementations have no text metrics.
      return w > 0 && Number.isFinite(w) ? w : Array.from(text).length * size;
    }
    let text = value;
    if (measure(text) > space) {
      const chars = Array.from(value);
      let low = 0, high = chars.length;
      while (low + 1 < high) {
        const mid = Math.floor((low + high) / 2);
        if (measure(chars.slice(0, mid).join('') + '…') <= space) low = mid;
        else high = mid;
      }
      text = chars.slice(0, low).join('') + '…';
    }
    const offset = align === 'left' ? 0 : measure(text) / (align === 'right' ? 1 : 2);
    pen.text(text, Math.round(x - offset), y);
  }

  box(0, 0, 600, 900, '#F5F7EE');
  box(0, 0, 600, 198, '#095D4C');
  box(36, 32, 44, 44, '#FFE4AA', 13);
  label('词', 58, 63, 26, ink, 40, 'center', true);
  label('单词闯关', 94, 63, 25, '#FFFFFF', 186, 'left', true);
  const days = report.daily.slice(-7);
  // Older clients can return only the days with activity. The report's
  // actual period must not shrink to the first/last occupied column.
  const validDate=(value:string|undefined)=>!!value && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const range=validDate(report.period?.start) && validDate(report.period?.end) && report.period.start<=report.period.end;
  const start=range?report.period.start:days[0]?.date;
  const end=range?report.period.end:days[days.length-1]?.date;
  const period = start && end ? start + ' 至 ' + (start.slice(0,4)===end.slice(0,4)?end.slice(5):end) : '近 7 天';
  label(period, 558, 62, 18, '#D8F7E6', 334, 'right');
  // Never paint a child's nickname, grade, score or error list on a shareable image.
  label(familyOnly ? title : '我的单词成长周记', 40, 132, 34, '#FFFFFF', 520, 'left', true);

  box(26, 162, 548, 130, '#FFFFFF', 24);
  const stats = [[String(report.studiedCount), '学习词次'], familyOnly ? [weeklyAccuracy(report), '正确率'] : [String(days.filter(d => d.count > 0).length), '练习天数'], [String(report.streak), '连续天数']];
  stats.forEach(([value, name], i) => {
    const x = 124 + i * 176;
    if (i) box(x - 88, 190, 2, 72, '#E1EFE9');
    label(value, x, 222, 38, green, 166, 'center', true);
    label(name, x, 261, 21, muted, 156, 'center');
  });

  box(26, 308, 548, 246, '#FFFFFF', 24);
  label('近 7 天学习足迹', 54, 354, 25, ink, 304, 'left', true);
  label('每天练习的词次', 546, 353, 18, muted, 186, 'right');
  const max = Math.max(1, ...days.map(day => day.count));
  box(52, 494, 496, 2, '#DFEDE6');
  days.forEach(({ date, count }, i) => {
    const x = 300 + (i - (days.length - 1) / 2) * 72;
    const h = count > 0 ? Math.max(6, Math.round(count * 98 / max)) : 0;
    if (h) box(x - 15, 494 - h, 30, h, '#28A782', 9);
    label(String(count), x, 481 - h, 19, count > 0 ? green : muted, 68, 'center', true);
    label(date.slice(5), x, 527, 17, muted, 68, 'center');
  });

  box(26, 570, 548, 262, '#FFFFFF', 24);
  if (!familyOnly) {
    label('我的下一次小挑战', 54, 615, 25, ink, 470, 'left', true);
    const ideas = report.studiedCount
      ? ['挑一个喜欢的词，先不看答案。','想一想它的意思，再把它读出来。','用这个词，给家人说一句话吧！']
      : ['听一听第一个单词。','跟着读一遍，猜猜它是什么意思。','合上词卡，试着再说一次。'];
    ideas.forEach((idea, i) => {
      const y = 666 + 57 * i;
      box(53, y - 23, 34, 34, '#DDF5E8', 14);
      label(String(i+1), 70, y, 18, green, 28, 'center', true);
      label(idea, 103, y, 21, ink, 440);
    });
    label('单词闯关   ·   每次进步都值得记录', 300, 875, 21, muted, 530, 'center');
    return;
  }
  label(Math.max(report.wrongTop.length,report.wrongWordCount??0)>3?'近 7 天错词（先看 3 个）':'近 7 天答错的词', 54, 615, 25, ink, 360, 'left', true);
  const words = report.wrongTop.slice(0, 3);
  if (!words.length) {
    box(54, 647, 492, 150, '#EFF8F3', 18);
    const unavailable=!!report.wrongWordCount;
    label(unavailable ? '本期有错词，暂时无法显示' : report.studiedCount ? '近 7 天没有答错的词' : '近 7 天还没有普通练习词次', 300, 715, 24, green, 466, 'center', true);
    label(unavailable ? '请在家长中心重新读取周报' : report.studiedCount ? '挑一个喜欢的词，试着造个句吧' : '记忆小测和小屋任务单独统计', 300, 755, 20, muted, 466, 'center');
  } else {
    words.forEach((word, i) => {
      const y = 656 + i * 63;
      if (i) box(54, y - 31, 492, 1, '#E3EFE7');
      label(word.spelling, 54, y, 22, ink, 345, 'left', true);
      const labelPrefix=word.revised?'作答时版本 · ':word.retired?'历史词条 · ':word.legacyMeaning?'当前词义 · ':'';
      label(labelPrefix + word.meaning, 54, y + 23, 18, muted, 345);
      label('答错 ' + word.wrongCount + ' 次', 546, y + 10, 19, '#974512', 134, 'right', true);
    });
  }
  label('家庭版 · 含个人学习记录，请勿公开转发', 300, 875, 21, muted, 530, 'center');
}
