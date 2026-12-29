import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const db = gain => 20 * Math.log10(gain);

// This is a listening comparison, not a new set of recordings. Keep the
// unmodified MP3s and attenuate only in the review player's candidate path.
export function listeningCandidate(pair) {
  const {activeDifferenceDb:delta,peakWord,peakExample}=pair;
  if (![delta,peakWord,peakExample].every(Number.isFinite) || peakWord<=0 || peakExample<=0 ||
      Math.abs(delta)>90 || peakWord>4 || peakExample>4) throw Error('复听数据无效，请重新检查录音。');
  const trim = 10 ** (-Math.min(6, Math.max(0, Math.abs(delta)-3))/20);
  const reserve = peak => peak>=1 ? .89/peak : 1;
  const gains = [Math.min(reserve(peakWord),delta>0?trim:1),Math.min(reserve(peakExample),delta<0?trim:1)];
  return {gains,projectedDb:delta+db(gains[0]/gains[1])};
}

export function buildListeningReview(rows, clips, report) {
  if (!report || report.format !== 'wordquest-audio-check-v2') return null;
  const sourceId = digest(JSON.stringify([...clips.keys()].sort()));
  if (report.sourceId!==sourceId || report.missing?.length || report.overview?.silent!==0 ||
      !Array.isArray(report.pairs) || !report.pairs.length)
    throw Error('录音报告与当前素材不一致，请重新生成。');
  const catalogue=new Map();
  for (const r of rows) {
    if(!r.recordings.every(Boolean))continue;
    const key=r.recordings.join('/');
    if (!catalogue.has(key)) catalogue.set(key, r);
  }
  const pairs=[], seen=new Set(), audio=Object.create(null);
  for(const pair of report.pairs){
    const ids=[pair.one,pair.two];
    const key=ids.join('/');
    const row=catalogue.get(key);
    if(!row || seen.has(key))continue;
    const {gains,projectedDb}=listeningCandidate(pair);
    for(const id of ids){
      const bytes=clips.get(id);
      if(!bytes || digest(bytes).slice(0,24)!==id) throw Error('无法核对复听片段');
      audio[id]=bytes.toString('base64');
    }
    seen.add(key);
    pairs.push({key,ids,word:row.spelling,meaning:row.meaning,example:row.example,
      peaks:[pair.peakWord,pair.peakExample],delta:pair.activeDifferenceDb,gains,projectedDb});
  }
  if (!pairs.length) return null;
  const priority=p=>p.peaks.some(n=>n>=1)?100+Math.max(...p.peaks):Math.abs(p.delta);
  pairs.sort((a,b)=>priority(b)-priority(a)||a.key.localeCompare(b.key));
  const batch=digest(JSON.stringify(pairs)).slice(0,24);
  const data=JSON.stringify({pairs,audio,batch}).replaceAll('<','\\u003c');
  return readFileSync(new URL('./listening-review.html',import.meta.url),'utf8')
    .replace('/*AUDITION_DATA*/',()=>data);
}
