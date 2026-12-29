// Aggregate the full run. Never truncate failures or assign credit for duplicate names.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { checkBatch } from '../evidence-batch.mjs';
const root = process.argv[2];
if (!root) throw new Error('请提供本轮实际测试文件目录');
async function load(name) {
  try {
    return JSON.parse((await readFile(join(root, name), 'utf8')).replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}
const physical = new Map([
  [
    '安卓真机',
    [
      '签名安装包全新安装并完成首次启动',
      '覆盖升级后保留原孩子和离线课包',
      '返回键从小屋回学习页时恢复竖屏',
      '竖屏和横屏切换各三次，双指缩放比例保持一致',
      '后台停留五分钟后从原题继续',
      '断网答完所有题并重启手机后恢复提交',
      'TalkBack 读出按钮和作答反馈',
      '中低端设备测冷启动、首次入屋和发热',
    ],
  ],
  [
    'iOS 真机',
    [
      'TestFlight 新安装并完成首次启动',
      '刘海和底部手势区域内所有按钮可操作',
      '小屋横屏后回到竖屏学习页',
      '静音开关和蓝牙耳机切换后的听力恢复',
      '后台被系统回收后恢复答题',
      'iOS WebKit 断网及网络恢复验证',
      'VoiceOver 按页面顺序朗读',
      '低内存和手势返回后进入小屋稳定',
    ],
  ],
  [
    '微信正式环境',
    [
      '微信开发者工具及体验版均通过真实 App ID 核验',
      '已注册业务域名加载小屋且证书有效',
      '入屋凭据绑定当前孩子，两个家庭相互隔离',
      '返回时小屋待收消息写入周报',
      '安卓微信从低网络质量切回 Wi-Fi 后仍可重试',
      'iOS 微信验证 WebView 手势与离线图片',
      '小程序审核和版本更新流程核验',
      '微信正式商户签名、退款及订单对账核验',
    ],
  ],
  [
    '发布及学习试用',
    [
      '使用签名产物核对应用标识和隐私声明',
      '手机跨地区访问正式域名和 CDN 冷资源',
      '两档设备测入屋 P75 及学习页交互延迟',
      '低年级首次操作现场观察',
      '高年级首次操作现场观察',
      '教师审核课包的音素、词义及题目难度',
      '正式试用第 7 天无提示回忆',
      '正式试用第 30 天无提示回忆及迁移',
    ],
  ],
]);

const inputs = [
  ['mobile-contracts.json', '移动端接口'],
  ['learning.json', '学习服务'],
  ['h5-viewport.json', '手机视口'],
  ['native-app.json', 'App 资源'],
  ['mini-app.json', '小程序'],
  ['room-backend.json', '小屋后台'],
  ['room-client.json', '小屋前端'],
];
const additional = (await readdir(root))
  .filter((n) => /^h5-[\w.-]+\.json$/.test(n) && n !== 'h5-viewport.json')
  .sort();
for (const extra of additional) inputs.push([extra, '手机视口']);
const manifest = await checkBatch(root, inputs.map(([f]) => f).concat('physical.json'));
const suite = new Map(),
  ranks = { passed: 0, blocked: 1, missing: 2, failed: 3 };
const labels = { passed: '通过', failed: '失败', blocked: '待外部条件', missing: '缺少记录' };
function add(key, category, name, status, evidence) {
  const state = Object.hasOwn(labels, status) ? status : 'missing';
  const prior = suite.get(key);
  if (!prior) suite.set(key, { category, name, status: state, evidence, attempts: 1 });
  else {
    prior.attempts++;
    if (ranks[state] > ranks[prior.status]) {
      prior.status = state;
      prior.evidence = evidence;
    }
  }
}
for (const [file, category] of inputs) {
  const data = await load(file);
  const cases =
    file === 'learning.json'
      ? (data.testResults || []).flatMap((group) =>
          (group.assertionResults || []).map((item) => ({
            file: group.name?.replaceAll('\\', '/').split('/backend-English/').at(-1),
            name: item.fullName || [...(item.ancestorTitles || []), item.title].join(' / '),
            status: item.status,
          })),
        )
      : data.results || data.outcomes || [];
  if (!cases.length || (data.total !== undefined && data.total !== cases.length))
    add(file, category, '用例缺失或报告总数不匹配', 'missing', file);
  if (
    data.success === false ||
    data.numFailedTestSuites ||
    data.totals?.failed ||
    data.totals?.cancelled ||
    data.failed
  )
    process.exitCode = 1;
  for (const row of cases) {
    const status = ['pending', 'todo', 'skipped'].includes(row.status) ? 'blocked' : row.status;
    const display = [row.file, row.name, row.engine || data.engine, row.device].filter(Boolean).join(' · ');
    const key = JSON.stringify([
      category,
      row.file || '',
      row.id || row.name,
      row.engine || data.engine || '',
      row.device || '',
      row.parameters || null,
    ]);
    add(key, category, display || '未命名', row.name ? status : 'missing', file);
  }
}
const manual = await load('physical.json');
for (const [category, names] of physical)
  for (const name of names) {
    const matches = (manual.items || []).filter((r) => r.category === category && r.name === name);
    if (!matches.length) add(name, category, name, 'blocked', '等待真机、账号或试用');
    for (const item of matches) {
      const valid =
        manifest.ok &&
        item.build === manifest.build &&
        item.device?.trim() &&
        item.reviewer?.trim() &&
        /^\d{4}-\d\d-\d\d$/.test(item.date || '') &&
        Number.isFinite(Date.parse(item.date)) &&
        item.evidence?.trim();
      add(
        name,
        category,
        name,
        valid ? item.status : 'missing',
        valid ? [item.date, item.device, item.reviewer, item.evidence].join(' · ') : '人工记录未核对',
      );
    }
  }
const all = [...suite.values()].sort((a, b) => ranks[b.status] - ranks[a.status]);
const escape = (s) =>
  String(s)
    .replaceAll('|', '\\|')
    .replace(/[\r\n]+/g, ' ');
console.log('# 项目全量测试记录\n');
console.log(
  Object.entries(labels)
    .map(([status, label]) => label + ' ' + all.filter((item) => item.status === status).length)
    .join(' · ') + '\n',
);
console.log(
  '构建核对 · ' + manifest.message + '。共 ' + all.length + ' 个不同场景。重试显示次数，取本轮最严重结果。\n',
);
console.log('| 序号 | 范围 | 验收场景 | 结果 | 次数 | 证据 |\n| ---: | --- | --- | --- | ---: | --- |');
all.forEach((r, i) =>
  console.log(
    '| ' +
      [i + 1, r.category, r.name, labels[r.status], r.attempts, r.evidence].map(escape).join(' | ') +
      ' |',
  ),
);
if (
  !manifest.ok ||
  all.some(
    (x) => x.status === 'failed' || x.status === 'missing' || (x.attempts > 1 && x.status === 'blocked'),
  )
)
  process.exitCode = 1;
