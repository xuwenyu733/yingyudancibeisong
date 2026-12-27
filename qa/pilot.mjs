import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const arms = ['baseline', 'adaptive', 'adaptive-room'];
const ages = ['1-2', '3-6', '7-9'];
const checkpoints = ['d7', 'd30', 'transfer'];
const identifier = /^P-\d{4,8}$/;
const check = (condition, message) => { if (!condition) throw new Error(message); };
const mean = (items) => items.reduce((a,b) => a+b,0) / items.length;
const round = value => Number(value.toFixed(2));
const percent = value => round(value * 100);
const plain = value => value && Object.getPrototypeOf(value) === Object.prototype;

function shuffle(values, random) {
  const result = [...values];
  for(let i=result.length-1;i>0;i--){
    const j = random(i+1);
    [result[i],result[j]] = [result[j],result[i]];
  }
  return result;
}

function rosterIndex(rows, mayIncludeArm = false) {
  check(Array.isArray(rows) && rows.length>0,'请提供非空匿名名单');
  const map = new Map();
  const keys = mayIncludeArm ? ['id','age','arm'] : ['id','age'];
  for (const row of rows) {
    check(plain(row) && Object.keys(row).length===keys.length && Object.keys(row).every(k=>keys.includes(k)) &&
      identifier.test(row.id||'') && ages.includes(row.age) && (!mayIncludeArm||arms.includes(row.arm)), '名单仅接受匿名 P-编号、学段和已分配组');
    check(!map.has(row.id),'匿名编号重复');
    map.set(row.id,row);
  }
  return map;
}

export function assign(rows, random = randomInt) {
  const subjects = [...rosterIndex(rows).values()];
  return ages.flatMap(age => {
    const cohort = shuffle(subjects.filter(row=>row.age===age),random);
    const allocation = shuffle(arms,random);
    return cohort.map((row,i)=>({...row,arm:allocation[i%allocation.length]}));
  }).sort((a,b)=>a.id.localeCompare(b.id));
}

function averageInterval(first, second, random) {
  if (first.length<10 || second.length<10) return null;
  const resample = values => mean(values.map(()=>values[random(values.length)]));
  const differences = Array.from({length:2500},()=>resample(first)-resample(second)).sort((a,b)=>a-b);
  return [percent(differences[62]),percent(differences[2437])];
}

export function summarize(assignment, results, random = randomInt) {
  const subjects = rosterIndex(assignment,true);
  check(Array.isArray(results),'匿名成绩必须是数组');
  const records = new Map();
  for (const row of results) {
    check(plain(row) && Object.keys(row).every(key=>['id','activeMinutes',...checkpoints].includes(key)) &&
      subjects.has(row.id) && !records.has(row.id),'成绩编号必须来自当前试用名单，并且每人只提交一行');
    if (row.activeMinutes!==undefined) check(Number.isFinite(row.activeMinutes) && row.activeMinutes>=0 && row.activeMinutes<=300,'有效学习分钟须在 0 至 300 之间');
    for (const name of checkpoints) {
      const measurement = row[name];
      if (measurement===undefined || measurement===null) continue;
      check(plain(measurement) && Object.keys(measurement).length===2 && Number.isInteger(measurement.correct) &&
        Number.isInteger(measurement.total) && measurement.total>0 && measurement.total<=200 &&
        measurement.correct>=0 && measurement.correct<=measurement.total,'首答成绩需要正确的 correct 和 total');
    }
    records.set(row.id,row);
  }

  return ['all',...ages].map(age => {
    const groups = Object.fromEntries(arms.map(arm => {
      const cohort = assignment.filter(row=>(age==='all'||row.age===age)&&row.arm===arm);
      const data = cohort.map(row=>records.get(row.id)).filter(Boolean);
      const minutes = data.filter(row=>row.activeMinutes!==undefined).map(row=>row.activeMinutes);
      const measures = Object.fromEntries(checkpoints.map(name=>[name,data.map(row=>row[name]).filter(Boolean).map(value=>value.correct/value.total)]));
      const matched = data.filter(row => row.d7 && row.d30);
      const differences = matched.map(row => row.d30.correct / row.d30.total - row.d7.correct / row.d7.total);
      const pairedDays = {
        participants: matched.length,
        missingEither: cohort.length - matched.length,
        changePoints: matched.length ? percent(mean(differences)) : null,
      };
      return [arm,{assigned:cohort.length,minutes,measures,pairedDays}];
    }));
    const comparison = (arm, reference) => Object.fromEntries(checkpoints.map(name=>{
      const current=groups[arm].measures[name], baseline=groups[reference].measures[name];
      return [name,current.length&&baseline.length
        ? {deltaPoints:percent(mean(current)-mean(baseline)), confidence95:averageInterval(current,baseline,random)} : null];
    }));
    const armsSummary = Object.fromEntries(Object.entries(groups).map(([arm,group])=>[arm,{
      assigned:group.assigned,
      pairedDays:group.pairedDays,
      timedParticipants:group.minutes.length,
      meanActiveMinutes:group.minutes.length?round(mean(group.minutes)):null,
      measures:Object.fromEntries(checkpoints.map(name=>{
        const values=group.measures[name];
        return [name,{
          participants:values.length, missed:group.assigned-values.length,
          coveragePercent:group.assigned ? percent(values.length/group.assigned) : null,
          correctPercent:values.length?percent(mean(values)):null,
        }];
      })),
    }]));
    // Report group-level missingness alongside scores. A participant-paired
    // change is descriptive only; it does not establish a causal effect.
    const cautions = [];
    if (arms.some(arm=>groups[arm].assigned && groups[arm].pairedDays.participants < 10)) {
      cautions.push('至少一组完成两次小测的孩子少于 10 人，请先看样本数，不做优劣排名。');
    }
    if (arms.some(arm=>groups[arm].pairedDays.missingEither)) {
      cautions.push('配对变化只统计同时参加第 7 和第 30 天测验的孩子。缺测未按答错处理。');
    }
    return {age, arms:armsSummary, cautions, adaptiveVsBaseline:comparison('adaptive','baseline'), roomVsAdaptive:comparison('adaptive-room','adaptive')};
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [command, first, second, ...rest] = process.argv.slice(2);
    const read = async path => JSON.parse(await readFile(path,'utf8'));
    check(rest.length===0 && ((command==='assign'&&first&&!second)||(command==='report'&&first&&second)),
      '用法 node qa/pilot.mjs assign roster.json 或 node qa/pilot.mjs report assignment.json results.json');
    const result = command==='assign' ? assign(await read(first)) : summarize(await read(first),await read(second));
    console.log(JSON.stringify(result,null,2));
  } catch (error) { console.error(error.message); process.exitCode=1; }
}
