// Produce a local-only, aggregate report. The two tables never share data.
// node qa/learning-checks.mjs pace.jsonl [assignment.json results.json]
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {summarize} from './pilot.mjs';

const books = new Map([['pep-g1a-v1','一上'],['pep-g3a-v1','三上'],['pep-g7a-v1','七上'],['pep-g8b-v1','八下'],['pep-g9-all-v1','九年级全册']]);
const attendance = new Map([['fixed','每天定时'],['weekend','周末延后'],['absence','间歇缺席'],['deferred','延迟补交'],['split','早晚分练']]);
const conditions = ['bookId','rhythm','limit','misses'];
const fields = ['maxBacklog','maxLateDays','introducedBy30','introducedBy90'];
const arms = {baseline:'固定目标',adaptive:'复习调节','adaptive-room':'复习调节和小屋'};
const points = {d7:'第 7 天',d30:'第 30 天',transfer:'新语境'};
const first = [
  '# 学习排程与回访核对',
  '',
  '## 一　90 天模拟任务量',
  '',
  '每格左边为固定目标，右边为复习调节。模拟只计算任务量，不能反映儿童的真实记忆或偏好。',
  '',
  '| 词书 | 到课 | 每日目标 | 设错 | 最多积压 | 最长逾期天数 | 30 天接触新词 | 90 天接触新词 |',
  '| --- | --- | ---: | --- | --- | --- | --- | --- |',
];
const second = [
  '',
  '## 二　无提示首答回访',
  '',
  '仅使用传入的匿名回访记录。按人平均，未参加、缺少明细及全部使用辅助的参与者不作答错处理。低于 10 人不显示分组正确率。题组、到课率和计时条件不同会影响解读。',
  '',
  '| 条件 | 时间 | 无提示人数 / 分配人数 | 缺测人数 | 无明细人数 | 全部辅助或排除人数 | 辅助题次 | 排除题次 | 独立首答正确率 |',
  '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
];
const line = cells => '| '+cells.join(' | ')+' |';
export function report(pace, assignment, results) {
  if((assignment==null)!==(results==null))throw Error('名单和回访结果必须同时提供。');
  const lines = [...first];
  const seen=new Set();
  for(const {fixed:a,balanced:b} of pace){
    if(!a||!b||!books.has(a.bookId)||!attendance.has(a.rhythm)||![1,10,30].includes(a.limit)||
      a.enabled!==false||b.enabled!==true||typeof a.misses!=='boolean'||conditions.some(k=>a[k]!==b[k])||
      fields.some(k=>[a[k],b[k]].some(n=>n<0 || (k==='maxLateDays'?!Number.isFinite(n):!Number.isSafeInteger(n)))))
      throw Error('两种排程的输入条件不一致或指标缺失。');
    const key=conditions.map(k=>a[k]).join('/');
    if(seen.has(key))throw Error('模拟条件重复。');
    seen.add(key);
    const show = n => String(Number(n.toFixed(3)));
    lines.push(line([books.get(a.bookId),attendance.get(a.rhythm),a.limit,a.misses?'有':'无',...fields.map(k=>show(a[k])+' → '+show(b[k]))]));
  }
  const expected=books.size * attendance.size * 3 * 2;
  if(seen.size!==expected)throw Error('缺少模拟条件，共需 '+expected+' 组配对结果。');
  lines.push(...second);
  const summary = assignment?summarize(assignment, results)[0]:null;
  for(const [arm,label] of Object.entries(arms))for(const [checkpoint,day] of Object.entries(points)){
    const group=summary?.independentRecall.arms[arm],d=group?.[checkpoint];
    if(!d){lines.push(line([label,day,...Array(7).fill('待采集')]));continue;}
    lines.push(line([label,day,d.participants+' / '+group.assigned,d.missing,d.noBreakdown,d.noIndependent,
      d.assistedItems,d.excludedItems,d.participants>=10?d.correctPercent+'%':'样本不足']));
  }
  lines.push('',summary?summary.readiness.scope:'尚无回访记录。以上各栏待采集，模拟结果不会填入本表。','');
  return lines.join('\n');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const args=process.argv.slice(2);
  if(![1,3].includes(args.length))throw Error('需提供模拟文件，可选匿名名单与回访结果两个文件。');
  const read=file=>readFileSync(file,'utf8').replace(/^\uFEFF/,'');
  const parse=s=>{try{return JSON.parse(s)}catch{throw Error('文件格式有误，请检查 JSON 或逐行模拟输入。')}};
  const pace=read(args[0]).trim().split(/\r?\n/).map(parse);
  const inputs=args.slice(1).map(file=>parse(read(file)));
  if(inputs.some(v=>!Array.isArray(v)))throw Error('匿名输入必须是数组。');
  process.stdout.write(report(pace,...inputs));
}
