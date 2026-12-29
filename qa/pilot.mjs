import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const arms = ['baseline', 'adaptive', 'adaptive-room'];
const ages = ['1-2', '3-6', '7-9'];
const checkpoints = ['d7', 'd30', 'transfer'];
const identifier = /^P-\d{4,8}$/;
const check = (condition, message) => {
  if (!condition) throw new Error(message);
};
const mean = (items) => items.reduce((a, b) => a + b, 0) / items.length;
const round = (value) => Number(value.toFixed(2));
const percent = (value) => round(value * 100);
const plain = (value) => value && Object.getPrototypeOf(value) === Object.prototype;

function shuffle(values, random) {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function rosterIndex(rows, mayIncludeArm = false) {
  check(Array.isArray(rows) && rows.length > 0, '请提供非空匿名名单');
  const map = new Map();
  const keys = mayIncludeArm ? ['id', 'age', 'arm'] : ['id', 'age'];
  for (const row of rows) {
    check(
      plain(row) &&
        Object.keys(row).length === keys.length &&
        Object.keys(row).every((k) => keys.includes(k)) &&
        typeof row.id === 'string' && identifier.test(row.id) &&
        ages.includes(row.age) &&
        (!mayIncludeArm || arms.includes(row.arm)),
      '名单仅接受匿名 P-编号、学段和已分配组',
    );
    check(!map.has(row.id), '匿名编号重复');
    map.set(row.id, row);
  }
  return map;
}

export function assign(rows, random = randomInt) {
  const subjects = [...rosterIndex(rows).values()];
  return ages
    .flatMap((age) => {
      const cohort = shuffle(
        subjects.filter((row) => row.age === age),
        random,
      );
      const allocation = shuffle(arms, random);
      return cohort.map((row, i) => ({ ...row, arm: allocation[i % allocation.length] }));
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

function averageInterval(first, second, random) {
  if (first.length < 10 || second.length < 10) return null;
  const resample = (values) => mean(values.map(() => values[random(values.length)]));
  const differences = Array.from({ length: 2500 }, () => resample(first) - resample(second)).sort(
    (a, b) => a - b,
  );
  return [percent(differences[62]), percent(differences[2437])];
}

// Reproducible resampling for the report only. Assignment uses randomInt.
export function replaySampler(seed = 260128) {
  let state = seed >>> 0;
  return (n) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state * n) / 4294967296);
  };
}
export function trialReadiness(assignment) {
  rosterIndex(assignment, true);
  const perAge = ages.map((age) => ({
    age,
    counts: arms.map((arm) => assignment.filter((r) => r.age === age && r.arm === arm).length),
  }));
  const ready = perAge
    .filter((row) => row.counts.some(Boolean))
    .every((row) => row.counts.every((n) => n >= 10));
  return { perAge, scope: ready ? '可收集分组试用数据，仍需核对完成率' : '仅用于可用性观察，组数或样本不足' };
}

// Do not infer recall from an assisted answer or legacy data without the
// response breakdown. Each participant has equal weight, not each item.
function recallByArm(cohort, records) {
  const points = {};
  const observations = (row, field) => records.get(row.id)?.[field];
  const score = m => m.unassistedCorrect / m.independent;
  for(const name of checkpoints){
    const measured = cohort.map(row => observations(row,name)).filter(Boolean);
    const detailed = measured.filter(m => m.independent !== undefined);
    const answered = detailed.filter(m => m.independent > 0);
    const values = answered.map(score);
    points[name]={
      values,
      report:{
        participants:values.length,
        missing:cohort.length-measured.length,
        noBreakdown:measured.length-detailed.length,
        noIndependent:detailed.length-answered.length,
        coveragePercent:cohort.length?percent(values.length/cohort.length):null,
        correctPercent:values.length?percent(mean(values)):null,
        independentItems:detailed.reduce((sum,m)=>sum+m.independent,0),
        assistedItems:detailed.reduce((sum,m)=>sum+m.assisted,0),
        excludedItems:detailed.reduce((sum,m)=>sum+m.excluded,0),
      },
    };
  }
  const paired=cohort.map(row=>records.get(row.id)).filter(row=>row?.d7?.independent>0&&row.d30?.independent>0);
  const matched=paired.filter(row=>row.d7.form && row.d7.form===row.d30.form);
  return {
    points,
    report:{
      assigned:cohort.length,
      ...Object.fromEntries(checkpoints.map(k=>[k,points[k].report])),
      paired:{
        participants:paired.length,
        sameForm:matched.length,
        differentOrUnknown:paired.length-matched.length,
        sameFormChangePoints:matched.length?percent(mean(matched.map(row=>score(row.d30)-score(row.d7)))):null,
      },
    },
  };
}

function compareRecall(groups) {
  // Independent stream keeps pre-existing descriptive results reproducible.
  const random=replaySampler();
  const compare=(target,reference)=>Object.fromEntries(checkpoints.map(name=>{
    const first=groups[target].recall.points[name].values;
    const other=groups[reference].recall.points[name].values;
    const comparable=Math.min(first.length,other.length)>=10;
    return [name,{
      participants:[first.length,other.length],
      comparable,
      deltaPoints:comparable?percent(mean(first)-mean(other)):null,
      confidence95:comparable?averageInterval(first,other,random):null,
    }];
  }));
  return {
    scope:'只统计有独立首答明细的参与者。按人平均，核对缺测、题组和学段后再解释差值。',
    arms:Object.fromEntries(arms.map(key=>[key,groups[key].recall.report])),
    adaptiveVsBaseline:compare('adaptive','baseline'),
    roomVsAdaptive:compare('adaptive-room','adaptive'),
  };
}
export function summarize(assignment, results, random = replaySampler()) {
  const subjects = rosterIndex(assignment, true);
  check(Array.isArray(results), '匿名成绩必须是数组');
  const records = new Map();
  for (const row of results) {
    check(
      plain(row) &&
        Object.keys(row).every((key) =>
          [
            'id',
            'activeMinutes',
            'minutesStatus',
            'roomTasks',
            'roomErrors',
            'activeDays',
            'voluntaryDays',
            ...checkpoints,
          ].includes(key),
        ) &&
        subjects.has(row.id) &&
        !records.has(row.id),
      '成绩编号必须来自当前试用名单，并且每人只提交一行',
    );
    if (row.activeMinutes !== undefined)
      check(
        Number.isFinite(row.activeMinutes) && row.activeMinutes >= 0 && row.activeMinutes <= 300,
        '有效学习分钟须在 0 至 300 之间',
      );
    check(
      row.minutesStatus === undefined || ['unknown', 'rounded', 'measured'].includes(row.minutesStatus),
      '计时来源无效',
    );
    for (const f of ['roomTasks', 'roomErrors', 'activeDays', 'voluntaryDays']) {
      if (row[f] !== undefined)
        check(
          Number.isSafeInteger(row[f]) && row[f] >= 0 && row[f] <= (f.endsWith('Days') ? 30 : 10000),
          '活动计数无效',
        );
    }
    if (row.voluntaryDays !== undefined)
      check(row.voluntaryDays <= row.activeDays, '无提醒回访天数不能超过学习天数');
    for (const name of checkpoints) {
      const measurement = row[name];
      if (measurement === undefined || measurement === null) continue;
      check(
        plain(measurement) &&
          Object.keys(measurement).every((k) =>
            [
              'total',
              'correct',
              'form',
              'independent',
              'unassistedCorrect',
              'assisted',
              'excluded',
              'exclusion',
            ].includes(k),
          ) &&
          Number.isInteger(measurement.correct) &&
          Number.isInteger(measurement.total) &&
          measurement.total > 0 &&
          measurement.total <= 200 &&
          measurement.correct >= 0 &&
          measurement.correct <= measurement.total,
        '首答成绩需要正确的 correct 和 total',
      );
      if (measurement.form !== undefined)
        check(typeof measurement.form==='string' && /^[A-Za-z0-9_.-]{1,36}$/.test(measurement.form), '题组标识无效');
      if (
        measurement.independent !== undefined ||
        measurement.unassistedCorrect !== undefined ||
        measurement.assisted !== undefined ||
        measurement.excluded !== undefined
      ) {
        const { total, correct, independent, unassistedCorrect, assisted, excluded, exclusion } = measurement;
        check(
          [independent, unassistedCorrect, assisted, excluded].every((v) => Number.isInteger(v) && v >= 0) &&
            independent + assisted + excluded === total &&
            unassistedCorrect <= independent &&
            unassistedCorrect <= correct &&
            correct - unassistedCorrect <= assisted + excluded,
          '首答、辅助与排除数量不一致',
        );
        if (excluded > 0 || exclusion!==undefined)
          check(excluded>0 && ['late', 'unverified', 'seen', 'other'].includes(exclusion), '请填写标准排除原因');
      } else check(measurement.exclusion === undefined, '不完整的首答明细');
    }
    records.set(row.id, row);
  }

  const output = ['all', ...ages].map((age) => {
    const groups = Object.fromEntries(
      arms.map((arm) => {
        const cohort = assignment.filter((row) => (age === 'all' || row.age === age) && row.arm === arm);
        const data = cohort.map((row) => records.get(row.id)).filter(Boolean);
        const minutes = data
          .filter(
            (row) =>
              row.activeMinutes !== undefined &&
              row.minutesStatus !== 'unknown' &&
              (row.activeMinutes > 0 || row.minutesStatus === 'measured'),
          )
          .map((row) => row.activeMinutes);
        const measures = Object.fromEntries(
          checkpoints.map((name) => [
            name,
            data
              .map((row) => row[name])
              .filter(Boolean)
              .map((value) => value.correct / value.total),
          ]),
        );
        const matched = data.filter((row) => row.d7 && row.d30);
        const differences = matched.map(
          (row) => row.d30.correct / row.d30.total - row.d7.correct / row.d7.total,
        );
        const pairedDays = {
          participants: matched.length,
          missingEither: cohort.length - matched.length,
          changePoints: matched.length ? percent(mean(differences)) : null,
        };
        const same = matched.filter((r) => r.d7.form && r.d7.form === r.d30.form);
        const different = matched.filter((r) => r.d7.form && r.d30.form && r.d7.form !== r.d30.form);
        const diff = (rows) => ({
          n: rows.length,
          changePoints: rows.length
            ? percent(mean(rows.map((r) => r.d30.correct / r.d30.total - r.d7.correct / r.d7.total)))
            : null,
        });
        const forms = {
          same: diff(same),
          different: diff(different),
          unknown: matched.length - same.length - different.length,
        };
        return [arm, { assigned: cohort.length, minutes, measures, pairedDays, forms, data, recall:recallByArm(cohort,records) }];
      }),
    );
    const comparison = (arm, reference) =>
      Object.fromEntries(
        checkpoints.map((name) => {
          const current = groups[arm].measures[name],
            baseline = groups[reference].measures[name];
          return [
            name,
            current.length && baseline.length
              ? {
                  deltaPoints:
                    name === 'transfer' && Math.min(current.length, baseline.length) < 10
                      ? null
                      : percent(mean(current) - mean(baseline)),
                  confidence95: averageInterval(current, baseline, random),
                  comparable: Math.min(current.length, baseline.length) >= 10,
                }
              : null,
          ];
        }),
      );
    const armsSummary = Object.fromEntries(
      Object.entries(groups).map(([arm, group]) => [
        arm,
        {
          assigned: group.assigned,
          forms: group.forms,
          engagement: Object.fromEntries(
            ['roomTasks', 'roomErrors', 'activeDays', 'voluntaryDays'].map((k) => {
              const a = group.data.map((r) => r[k]).filter(Number.isInteger);
              return [
                k,
                {
                  reported: a.length,
                  nonzero: a.filter((v) => v > 0).length,
                  total: a.reduce((n, v) => n + v, 0),
                },
              ];
            }),
          ),
          unpromptedDayPercent: (() => {
            const rows = group.data.filter((r) => r.activeDays && r.voluntaryDays !== undefined);
            return rows.length ? percent(mean(rows.map((r) => r.voluntaryDays / r.activeDays))) : null;
          })(),
          unknownTiming: group.data.length - group.minutes.length,
          roundedTiming: group.data.filter((r) => r.minutesStatus === 'rounded').length,
          pairedDays: group.pairedDays,
          timedParticipants: group.minutes.length,
          meanActiveMinutes: group.minutes.length ? round(mean(group.minutes)) : null,
          measures: Object.fromEntries(
            checkpoints.map((name) => {
              const values = group.measures[name];
              const samples = group.data.map((r) => r[name]).filter(Boolean);
              const volumes = samples.map((v) => v.total).sort((a, b) => a - b);
              const valid = samples.filter((v) => v.independent > 0);
              return [
                name,
                {
                  questionCounts: samples.length
                    ? {
                        minimum: volumes[0],
                        maximum: volumes.at(-1),
                        median: mean([
                          volumes[Math.floor((volumes.length - 1) / 2)],
                          volumes[Math.floor(volumes.length / 2)],
                        ]),
                        underThreePercent: percent(mean(volumes.map((n) => Number(n < 3)))),
                      }
                    : null,
                  independentRate: valid.length
                    ? percent(mean(valid.map((v) => v.unassistedCorrect / v.independent)))
                    : null,
                  independentParticipants: valid.length,
                  assisted: samples.reduce((n, v) => n + (v.assisted || 0), 0),
                  exclusions: Object.fromEntries(
                    ['late', 'unverified', 'seen', 'other'].map((reason) => [
                      reason,
                      samples
                        .filter((v) => v.exclusion === reason)
                        .reduce((n, v) => n + (v.excluded || 0), 0),
                    ]),
                  ),
                  participants: values.length,
                  missed: group.assigned - values.length,
                  coveragePercent: group.assigned ? percent(values.length / group.assigned) : null,
                  correctPercent: values.length ? percent(mean(values)) : null,
                },
              ];
            }),
          ),
        },
      ]),
    );
    // Report group-level missingness alongside scores. A participant-paired
    // change is descriptive only; it does not establish a causal effect.
    const cautions = [];
    for (const checkpoint of checkpoints)
      if (arms.some((a) => groups[a].assigned && groups[a].measures[checkpoint].length < 10))
        cautions.push(checkpoint + ' 有组别少于 10 名参与者，仅供描述。');
    if (arms.some((a) => groups[a].forms.unknown || groups[a].forms.different.n))
      cautions.push('配对包含不同或未知题组，不能把全部变化解释为遗忘。');
    if (!arms.every((a) => groups[a].assigned)) cautions.push('对照组不全，不支持效果排名。');
    if (arms.some((arm) => groups[arm].assigned && groups[arm].pairedDays.participants < 10)) {
      cautions.push('至少一组完成两次小测的孩子少于 10 人，请先看样本数，不做优劣排名。');
    }
    if (arms.some((arm) => groups[arm].pairedDays.missingEither)) {
      cautions.push('配对变化只统计同时参加第 7 和第 30 天测验的孩子。缺测未按答错处理。');
    }
    return {
      age,
      independentRecall:compareRecall(groups),
      scoreScope:'以下总成绩含辅助，旧记录也可能缺少首答明细。无提示回忆请看 independentRecall。',
      arms: armsSummary,
      cautions,
      adaptiveVsBaseline: comparison('adaptive', 'baseline'),
      roomVsAdaptive: comparison('adaptive-room', 'adaptive'),
    };
  });
  output[0].readiness = trialReadiness(assignment);
  for (const comparison of ['adaptiveVsBaseline', 'roomVsAdaptive']) {
    const eligible = output.slice(1).filter((r) => Object.values(r.arms).some((a) => a.assigned));
    for (const name of checkpoints) {
      const metric = output[0][comparison][name];
      const weights = eligible.map((r) => Object.values(r.arms).reduce((n, s) => n + s.assigned, 0));
      const strict=output[0].independentRecall[comparison][name];
      strict.standardizedPoints=eligible.every(r=>r.independentRecall[comparison][name].comparable)
        ? round(eligible.reduce((v,r,i)=>v+r.independentRecall[comparison][name].deltaPoints*weights[i],0)/assignment.length)
        : null;
      if (!metric) continue;
      metric.standardizedPoints = eligible.every((r) => r[comparison][name]?.comparable)
        ? round(
            eligible.reduce((v, r, i) => v + r[comparison][name].deltaPoints * weights[i], 0) /
              assignment.length,
          )
        : null;
    }
  }
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [command, first, second, ...rest] = process.argv.slice(2);
    const read = async (path) => JSON.parse(await readFile(path, 'utf8'));
    check(
      rest.length === 0 &&
        ((command === 'assign' && first && !second) || (command === 'report' && first && second)),
      '用法 node qa/pilot.mjs assign roster.json 或 node qa/pilot.mjs report assignment.json results.json',
    );
    const result =
      command === 'assign' ? assign(await read(first)) : summarize(await read(first), await read(second));
    if (command === 'assign') console.error(trialReadiness(result).scope);
    else result[0].resampling = { seed: 260128, draws: 2500, version: 1 };
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
