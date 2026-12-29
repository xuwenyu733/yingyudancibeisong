// Export the same PEP content the lesson API uses, without connecting to
// a family database. No logins, network requests or learner details.
import { includesSenseLabel } from './check-learning-assets.mjs';
import { buildListeningReview } from './listening-review.mjs';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const flag = name => process.argv.find(s => s.startsWith('--'+name+'='))?.slice(name.length+3);
const dist = resolve(flag('dist') || join(root,'backend-English/dist'));
// The legacy Windows WebKit media loader can read a Chinese HTML page but
// rejects local MP3 paths containing non-ASCII folder names.
const folder = process.platform==='win32'?'WordQuest-Review-':'单词闯关-教材校对-';
const out = resolve(flag('out') || join(homedir(),'Desktop',folder+new Date().toISOString().replace(/\D/g,'').slice(0,14)));
if(process.platform==='win32' && /[^\x20-\x7e]/.test(out))
  console.warn('当前路径含非英文字符。若本地录音无法播放，请用 Edge 打开或选择英文目录。');
if (existsSync(out)) throw Error('目标目录已存在。请用 --out=新文件夹 保留之前的校对记录。');
const {pepBooks,pepUnits,pepWords} = require(join(dist,'data/pep-catalog.js'));
const {toPublicWord} = require(join(dist,'common/word.js'));
const digest = value => createHash('sha256').update(value).digest('hex').slice(0,24);
const clips = new Map(), used = new Set();
const media = join(dist,'pronunciation/media');
for (const [key,parts] of Object.entries(require(join(media,'index.json')))) {
  if (!/^[ws][0-4][a-f0-9]$/.test(key)) throw Error('未识别的语音包');
  const bytes = readFileSync(join(media,key+'.mp3'));
  for (const [id,start,length] of parts) {
    const data = bytes.subarray(start,start+length);
    if (!/^[a-f0-9]{24}$/.test(id) || start < 0 || data.length !== length || digest(data)!==id || clips.has(id)) {
      throw Error('语音索引或内容校验失败');
    }
    clips.set(id,data);
  }
}
const books = new Map(pepBooks.map(b=>[b.id,b.name]));
const units = new Map(pepUnits.map(u=>[u.id,u]));
const counts = new Map();
const { editorialPrompt }=require(join(dist,'study/skill-training.js'));
const report=flag('audio-review')?JSON.parse(readFileSync(resolve(flag('audio-review')),'utf8')):null;
const checkIds=new Map((report?.pairs||[]).map(r=>[r.one+'|'+r.two,Math.round(r.activeDifferenceDb*10)/10]));
const peaks=new Set((report?.peaks||[]).map(p=>p.id));
const packaged=jsonClips();
function jsonClips(){
 const group=new Map();
 for(const [spelling,,,,id] of JSON.parse(readFileSync(join(root,'backend-English/src/data/pep-scenes-v1.json'),'utf8'))){
   const forms=group.get(id)||new Set();forms.add(spelling);group.set(id,forms)
 }
 return group;
}
const round=Number(flag('round')||1);
if(!Number.isSafeInteger(round)||round<1)throw Error('抽查轮次应为正整数');
const snapshot=flag('snapshot') && JSON.parse(readFileSync(resolve(flag('snapshot')),'utf8'));
if(snapshot && (snapshot.format!=='wq-catalog-v1'||!Array.isArray(snapshot.items)))throw Error('请选择后台导出的内容快照。');
const selected=snapshot?snapshot.items:pepWords;
const unique=new Set();
const rows = selected.map(raw=>{
  const {id:uid,unitId:unitKey,spelling:sp,meaning:zh,phonetic:ipa,example:ex}=raw;
  if(unique.has(uid)||![uid,unitKey,sp,zh,ipa,ex].every(v=>typeof v==='string'))throw Error('词条缺少必要字段或编号重复');
  unique.add(uid);
  const entry={id:uid,unitId:unitKey,spelling:sp,meaning:zh,phonetic:ipa,example:ex};
  if(snapshot){
    if(!raw.book||!raw.unitTitle)throw Error('缺少教材及单元');
    units.set(unitKey,{textbookId:unitKey,title:raw.unitTitle});
    books.set(unitKey,raw.book);
  }
  const word = toPublicWord(entry);
  const {id,unitId,spelling,meaning,phonetic,example,exampleZh,usageCue} = word;
  const unit = units.get(unitId);
  const book = books.get(unit.textbookId);
  const position = (counts.get(unitId)||0)+1;
  counts.set(unitId,position);
  if (!book || !spelling || !meaning || (!snapshot && (!example || !exampleZh))) throw Error('缺少教材内容 '+id);
  const recordings = [word.audioUrl,word.exampleAudioUrl].map(file=>{
    if(snapshot && (!file||!file.startsWith('pronunciation/')))return null;
    const key = /^pronunciation\/([0-9a-f]{24})\.mp3$/.exec(file)?.[1];
    if (!clips.has(key)) throw Error('缺少录音 '+id);
    used.add(key);
    return key;
  });
  const { exampleForm, recordingPhonetic } = word;
  if (exampleForm && (!example.includes(exampleForm.phrase) || !exampleForm.note.trim())) {
    throw Error('例句用法和原句不一致 '+id);
  }
  const flags = [];
  if (!phonetic && /^[a-z]+$/i.test(spelling)) flags.push('单词未标音标');
  if (!exampleZh) flags.push('缺少译句');
  if (recordings.includes(null)) flags.push('待配音');
  if (!exampleForm && !includesSenseLabel(spelling,example||'')) flags.push('核对例句中的词形或短语');
  const row = {id,book,unit:unit.title,unitId,position,spelling,meaning,phonetic,example,exampleZh,usageCue,recordings,flags};
  // Keep unchanged revisions identical. Preserve notes from the preceding
  // edition for these specific edits, but never carry approval to new text.
  const extra=editorialPrompt(word);
  const gap=checkIds.get(recordings.join('|'));
  if(typeof gap==='number'&&Number.isFinite(gap))flags.push('音量复听 · 去停顿差 '+gap+' dB');
  if(recordings.some(x=>peaks.has(x)))flags.push('复查峰值余量');
  const peers=[...(packaged.get(recordings[0])||[])].filter(x=>x!==spelling);
  if(peers.length)flags.push('同一录音 · '+peers.join(' / '));
  const updated = {...row,exampleForm,recordingPhonetic,...(extra?{extra}: {})};
  const previous = exampleForm || recordingPhonetic ? digest(JSON.stringify({
    ...row,phonetic:recordingPhonetic?'':phonetic,
    flags:exampleForm?['核对例句中的词形或短语']:['单词未标音标'],
  })) : undefined;
  return {...updated,previous,revision:digest(JSON.stringify({...updated,flags:undefined}))};
});
// Sampling is a view over the checked content. Never change review
// fingerprints or imply that the remaining words have passed manual review.
const byForm = new Map();
for (const row of rows) {
  const lower = row.spelling.toLowerCase();
  if (!byForm.has(lower)) byForm.set(lower, { forms:new Set(), meanings:new Set() });
  const group = byForm.get(lower);
  group.forms.add(row.spelling);
  group.meanings.add(row.meaning);
}
const sampled = new Map();
for (const row of rows) {
  const group=byForm.get(row.spelling.toLowerCase());
  row.casePair = group.forms.size>1 && group.meanings.size>1;
  const score = row.flags.length ? 4 : row.casePair ? 3 : row.exampleForm || row.recordingPhonetic ? 2 : row.usageCue ? 1 : 0;
  if(!sampled.has(row.unitId))sampled.set(row.unitId,[]);
  sampled.get(row.unitId).push({score,row});
}
for (const list of sampled.values()) {
 list.sort((a,b)=>b.score-a.score||a.row.revision.localeCompare(b.row.revision));
 list[(round-1)%list.length].row.sample=true;
}
const template = readFileSync(new URL('./teacher-review.html',import.meta.url),'utf8');
const audition = buildListeningReview(rows,clips,report);
const html = template.replace('静态教材 · 抽查轮次 1',(snapshot?'后台内容快照':'静态教材')+' · 抽查轮次 '+round).replace('/*REVIEW_DATA*/',()=>JSON.stringify(rows).replaceAll('<','\\u003c'));
mkdirSync(out,{recursive:true});
mkdirSync(join(out,'audio'));
for (const id of used) writeFileSync(join(out,'audio',id+'.mp3'),clips.get(id),{flag:'wx'});
if(audition)writeFileSync(join(out,'录音盲听.html'),audition,{flag:'wx'});
writeFileSync(join(out,'教材校对.html'),audition?
  html.replace('<!--AUDITION_LINK-->','<p><a href="./录音盲听.html" target="_blank" rel="noopener">打开录音盲听，分别核对耳机和外放效果</a></p>'):html,{flag:'wx'});
console.log(JSON.stringify({books:new Set(rows.map(r=>r.book)).size,units:counts.size,entries:rows.length,uniqueClips:used.size,
  sampled:sampled.size,casePairs:rows.filter(row=>row.casePair).length,
  explained:rows.filter(r=>r.exampleForm).length,clipReadings:rows.filter(r=>r.recordingPhonetic).length,
  marked:rows.filter(r=>r.flags.length).length,missingSinglePhonetic:rows.filter(r=>r.flags.includes('单词未标音标')).length,
  checkForms:rows.filter(r=>r.flags.includes('核对例句中的词形或短语')).length}));
