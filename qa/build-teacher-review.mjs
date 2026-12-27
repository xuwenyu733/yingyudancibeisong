// Export the same PEP content the lesson API uses, without connecting to
// a family database. No logins, network requests or learner details.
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
const out = resolve(flag('out') || join(homedir(),'Desktop','单词闯关-教材校对-'+new Date().toISOString().replace(/\D/g,'').slice(0,14)));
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
const rows = pepWords.map(entry=>{
  const word = toPublicWord(entry);
  const {id,unitId,spelling,meaning,phonetic,example,exampleZh,usageCue} = word;
  const unit = units.get(unitId);
  const book = books.get(unit.textbookId);
  const position = (counts.get(unitId)||0)+1;
  counts.set(unitId,position);
  if (!book || !spelling || !meaning || !example || !exampleZh) throw Error('缺少教材内容 '+id);
  const recordings = [word.audioUrl,word.exampleAudioUrl].map(file=>{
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
  if (!exampleForm && !example.toLowerCase().includes(spelling.toLowerCase())) flags.push('核对例句中的词形或短语');
  const row = {id,book,unit:unit.title,unitId,position,spelling,meaning,phonetic,example,exampleZh,usageCue,recordings,flags};
  // Keep unchanged revisions identical. Preserve notes from the preceding
  // edition for these specific edits, but never carry approval to new text.
  const updated = {...row,exampleForm,recordingPhonetic};
  const previous = exampleForm || recordingPhonetic ? digest(JSON.stringify({
    ...row,phonetic:recordingPhonetic?'':phonetic,
    flags:exampleForm?['核对例句中的词形或短语']:['单词未标音标'],
  })) : undefined;
  return {...updated,previous,revision:digest(JSON.stringify(updated))};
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
  const prior=sampled.get(row.unitId);
  if (!prior || score>prior.score || (score===prior.score && row.revision<prior.row.revision)) {
    sampled.set(row.unitId,{score,row});
  }
}
for (const { row } of sampled.values()) row.sample = true;
const template = readFileSync(new URL('./teacher-review.html',import.meta.url),'utf8');
const html = template.replace('/*REVIEW_DATA*/',()=>JSON.stringify(rows).replaceAll('<','\\u003c'));
mkdirSync(out,{recursive:true});
mkdirSync(join(out,'audio'));
for (const id of used) writeFileSync(join(out,'audio',id+'.mp3'),clips.get(id),{flag:'wx'});
writeFileSync(join(out,'教材校对.html'),html,{flag:'wx'});
console.log(JSON.stringify({books:books.size,units:counts.size,entries:rows.length,uniqueClips:used.size,
  sampled:sampled.size,casePairs:rows.filter(row=>row.casePair).length,
  explained:rows.filter(r=>r.exampleForm).length,clipReadings:rows.filter(r=>r.recordingPhonetic).length,
  marked:rows.filter(r=>r.flags.length).length,missingSinglePhonetic:rows.filter(r=>r.flags.includes('单词未标音标')).length,
  checkForms:rows.filter(r=>r.flags.includes('核对例句中的词形或短语')).length}));
