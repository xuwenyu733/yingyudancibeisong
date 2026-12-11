import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) throw new Error('请提供本轮实际测试文件目录');
async function load(name) {
  try { return JSON.parse((await readFile(join(root, name), 'utf8')).replace(/^\uFEFF/, '')); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}

function take(results, count, category, evidence) {
  const cleaned = results.slice(0, count).map(({name,status,file}) => ({
    name, category, status, evidence:evidence + (file ? ' · ' + file : ''),
  }));
  for (let i = cleaned.length; i < count; i++) cleaned.push({
    name:'缺少此项执行记录', category, status:'missing', evidence,
  });
  return cleaned;
}

function diversify(results, filter = () => true) {
  const groups = new Map();
  for (const row of results.filter(filter).sort((a,b) => a.file.localeCompare(b.file) || a.line - b.line || a.name.localeCompare(b.name))) {
    let cases = groups.get(row.file);
    if (!cases) groups.set(row.file, cases = []);
    if (!cases.some(item => item.name === row.name)) cases.push(row);
  }
  const choices = [...groups.values()];
  const result = [];
  for (let offset = 0; choices.some(cases => cases.length > offset); offset++) {
    for (const cases of choices) if (cases[offset]) result.push(cases[offset]);
  }
  return result;
}

const [contracts, learning, browser, native, mini, server, room] = await Promise.all(
  ['mobile-contracts.json','learning.json','h5-viewport.json','native-app.json','mini-app.json','room-backend.json','room-client.json'].map(load),
);
const jest = (learning.testResults || []).flatMap(group => group.assertionResults)
  .map(entry => ({ name:entry.title, status:entry.status === 'pending' ? 'blocked' : entry.status }));
const physical = new Map([
  ['安卓真机', [
    '签名安装包全新安装并完成首次启动', '覆盖升级后保留原孩子和离线课包', '返回键从小屋回学习页时恢复竖屏',
    '竖屏和横屏切换各三次，双指缩放比例保持一致', '后台停留五分钟后从原题继续',
    '断网答完所有题并重启手机后恢复提交', 'TalkBack 读出按钮和作答反馈', '中低端设备测冷启动、首次入屋和发热',
  ]],
  ['iOS 真机', [
    'TestFlight 新安装并完成首次启动', '刘海和底部手势区域内所有按钮可操作', '小屋横屏后回到竖屏学习页',
    '静音开关和蓝牙耳机切换后的听力恢复', '后台被系统回收后恢复答题', 'iOS WebKit 断网及网络恢复验证',
    'VoiceOver 按页面顺序朗读', '低内存和手势返回后进入小屋稳定',
  ]],
  ['微信正式环境', [
    '微信开发者工具及体验版均通过真实 App ID 核验', '已注册业务域名加载小屋且证书有效',
    '入屋凭据绑定当前孩子，两个家庭相互隔离', '返回时小屋待收消息写入周报',
    '安卓微信从低网络质量切回 Wi-Fi 后仍可重试', 'iOS 微信验证 WebView 手势与离线图片',
    '小程序审核和版本更新流程核验', '微信正式商户签名、退款及订单对账核验',
  ]],
  ['发布及学习试用', [
    '使用签名产物核对应用标识和隐私声明', '手机跨地区访问正式域名和 CDN 冷资源',
    '两档设备测入屋 P75 及学习页交互延迟', '低年级首次操作现场观察',
    '高年级首次操作现场观察', '教师审核课包的音素、词义及题目难度',
    '正式试用第 7 天无提示回忆', '正式试用第 30 天无提示回忆及迁移',
  ]],
]);
const suite = [
  ...take(contracts.outcomes || [], 65, '移动接口及试用工具','mobile-contracts.json'),
  ...take(jest, 24, '学习、家长和账号流程','learning.json'),
  ...take(browser.results || [], 77, '手机浏览器布局、触控与导航','h5-viewport.json'),
  ...take(native.outcomes || [], 16, 'App 打包资源及权限','native-app.json'),
  ...take(mini.outcomes || [], 4, '微信小程序打包与房间入口','mini-app.json'),
  ...take(diversify(server.outcomes || []), 100, '小屋服务、数据及权限','room-backend.json'),
  ...take(diversify(room.outcomes || [], item => !/\/(?:.*art|worker-isolation|house-template)\.test\.mjs$/.test(item.file)),
    182, '小屋移动交互、生活及社交','room-client.json'),
  ...[...physical].flatMap(([category,names]) => names.map(name => ({
    name, category, status:'blocked', evidence:'待对应设备、正式账号或实际试用',
  }))),
];
if (suite.length !== 500) throw new Error('台账必须有 500 行');

const labels = { passed:'通过', failed:'失败', blocked:'待外部条件', missing:'缺少记录' };
const counts = Object.keys(labels).map(status => [labels[status], suite.filter(item => item.status === status).length]);
const escape = value => String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
console.log('# App 与手机端 500 轮验收台账\n');
console.log(counts.map(([label,count]) => label + ' ' + count).join(' · ') + '\n');
console.log('每行对应一个独立验收场景。测试失败、缺少证据和等待真机的项目分别保留。\n');
console.log('| 轮次 | 范围 | 验收场景 | 结果 | 证据 |');
console.log('| ---: | --- | --- | --- | --- |');
for (const [index,row] of suite.entries()) console.log(
  '| ' + [String(index + 1).padStart(3,'0'),row.category,row.name,labels[row.status] || '未验证',row.evidence].map(escape).join(' | ') + ' |',
);
if (suite.some(row => row.status === 'failed' || row.status === 'missing' || !labels[row.status])) process.exitCode = 1;
