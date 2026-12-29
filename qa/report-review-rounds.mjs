import { checkBatch } from './evidence-batch.mjs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const learning = [
 ['emits production browser permissions only for the configured source','生产跨域仅允许明确配置的网站'],
 ['blocks migrated development passwords and development tokens while a configured admin can sign in','生产拒绝旧体验密码和开发会话，保留自设密码登录'],
 ['recovers only the enabled legacy superadmin by explicit bootstrap and preserves later credentials','显式恢复旧超级管理员时不会覆盖已设置的密码'],
 ['denies published passwords on mutations and retires legacy and previously issued tokens after rotation','拒绝设置公开密码，改密后旧管理会话失效'],
 ['keeps browser families separate and restores the saved daily goal','不同家庭隔离及日目标保存'],
 ['restores an existing child on a second device with family login','换设备找回已有孩子'],
 ['commits a practice one time and rolls back a practice with an invalid final answer','练习提交原子性与重复结算'],
 ['records a reading fallback separately from listening and preserves first-answer evidence','看词降级与首次听力分开统计'],
 ['grades the junior science cloze in its own skill without revealing its target','初中情境填词和独立能力评分'],
 ['opens fixed assessment windows and excludes the prior day’s exposure from clean samples','第 7 天和第 30 天窗口及近期接触排除'],
 ['keeps room lesson evidence separate and reconciles identical replays only for the same child','情境学习记录独立且按孩子重放'],
 ['keeps one family’s devices on their selected child and prevents submissions from another family','同家庭跨设备切换与跨家庭拦截'],
 ['consumes a recovery code once and revokes the previous learning sessions','恢复码只用一次且撤销旧登录'],
 ['settles an offline lesson after another device fills the daily quota without issuing more rewards','跨设备额度已满后仍可保存离线答题，积分不重复'],
 ['checks a signed payment once, rejects amount mismatches, and keeps query timeouts pending','支付签名、金额差错、重复通知和超时'],
 ['previews a bulk vocabulary correction before publishing it atomically','词库原子发布与撤销'],
];
const roomBackend = [
 ['guardian visit pause revokes existing invitations and blocks only that child','家长暂停指定孩子的参观并终止旧邀请'],
 ['room ticket redemption binds the verified child and refuses a mismatch without consuming the ticket','入屋凭证绑定孩子且错误请求不消耗凭证'],
 ['real MySQL repeated simultaneous first entries keep one identity and one-use independent sessions','真实 MySQL 同时首次进入身份一致'],
 ['real MySQL transactional saves, indexes, precise IDs, conflicts and restore','真实 MySQL 存档冲突与恢复'],
 ['real MySQL authority rejects forged assets and commits concurrent commands exactly once','真实 MySQL 并发记账一次及资产服务端核验'],
 ['real MySQL four digit designs: authenticated publish, stable per-floor codes, revisions, persistence and privacy','四位码分层、隐私与发布版本'],
 ['real MySQL life: atomic rewards, all nine activities, privacy, restart and recovery','小屋活动事务及重启后恢复'],
 ['real MySQL child identities and unlimited online statistics survive legacy locks and restarts','换网关保留小屋身份与时长记录'],
 ['moderation queue prioritizes privacy, requires an operator and records a single concurrent receipt','聊天隐私举报优先，审核须留人员和结果，并发只记一次'],
 ['paid floor creation selects the new floor and safely preserves fresh shared bank during follow-up operations','二层扩建、层级切换与共享钱包'],
 ['rollback failure and uncertain commit are never replayed','提交结果不确定时避免二次写账'],
 ['invalid entry requests are throttled before reaching upstream or database','入屋请求限流在上游访问之前'],
 ['visitor floor cache follows save revisions while every roster poll rechecks consent','访客列表查验授权与缓存版本'],
 ['public snapshots exclude session/account identifiers and cap occupancy','访客快照剔除私有身份字段'],
 ['连接恢复后远端已有更新（revision 领先）：进入冲突态且本机修改保留','重连冲突保留本机编辑'],
];
const roomClient = [
 ['four room activities use explicit ordered steps and valid distinct choices','四条英语活动有独立步骤和有效选项'],
 ['water needs two actions, first wrong selection and hints survive reload, and controls cannot skip a step','浇水顺序与首答、提示跨刷新保留'],
 ['novel balcony evidence requires completion, separates support, and is repeatable for sync deduplication','新场景小测区分辅助并安全重复提交'],
 ['verified room fragment is removed and the bound child survives only the same room token and identity','一次性链接清理和本机孩子绑定'],
 ['old room servers and unverified URL child overrides can still enter without emitting a child binding','旧入屋链接兼容并排除未经确认的学习数据'],
 ['room English lesson plays recorded audio, accepts a real 3D click, survives rotation and resumes per child','英文学堂实点、旋转、双窗口和轻量模式'],
 ['mobile feedback: native rotation fallback, accessible newly placed item and responsive garden','手机转屏降级、花园与新摆件操作'],
 ['mobile friend scrolling, invitation haptics and unobtrusive visiting controls','手机好友滚动和邀请反馈'],
 ['floor world save controls work in desktop and narrow embedded rooms','电脑和窄窗口的独立楼层备份'],
 ['pet preview stops work offscreen, avoids fractional-DPR reallocations and recovers GPU context','3D 离屏暂停与图形上下文恢复'],
 ['shop uses a static room presentation instead of continuously compositing WebGL','商店打开期间暂停重复渲染'],
];
const pilot = [
 ['assigns anonymous participants evenly within each learning stage','分龄匿名试用随机分组'],
 ['credits each child equally, reports missing checkpoints and separates room effects','试用测量以孩子计数并报告漏测'],
];
const operations = [
 ['browser.log','Room lesson evidence reached the weekly report without changing the wallet.','仓鼠屋英语成绩写入周报，且练习不会改动积分'],
 ['mini-package-after.log','WeChat Mini Program package size passed.','微信小程序主包与总包体积达标'],
 ['assets.log','Validated two versioned course packs','都可离线的双端音频图片课包'],
 ['migration.log','Legacy migration, repeated deployment and backup comparison passed.','学习旧库备份校验、迁移和重复部署'],
 ['browser.log','PC passed offline media, reload, reconnection and exactly-one settlement.','电脑浏览器实际断网、播音、刷新和结算'],
 ['browser.log','H5 passed offline media, reload, reconnection and exactly-one settlement.','手机 H5 实际断网、播音、刷新和结算'],
];
const cases = [
 ...learning.map(([needle,label])=>({file:'learning.json',type:'jest',needle,label})),
 ...roomBackend.map(([needle,label])=>({file:'room-backend.tap',type:'tap',needle,label})),
 ...roomClient.map(([needle,label])=>({file:'room-client.tap',type:'tap',needle,label})),
 ...pilot.map(([needle,label])=>({file:'pilot.tap',type:'tap',needle,label})),
 ...operations.map(([file,needle,label])=>({file,type:'line',needle,label})),
];
if (cases.length!==50) throw new Error('复查场景必须正好 50 项');
const base = process.argv[2];
if(!base) throw new Error('请提供实际测试输出目录');
const contents = new Map();
for(const {file} of cases) {
 if(contents.has(file))continue;
 try{contents.set(file,(await readFile(join(base,file),'utf8')).replace(/^\uFEFF/,''));}
 catch(error){if(error.code!=='ENOENT')throw error;contents.set(file,'');}
}
let assertions = [];
try{assertions=JSON.parse(contents.get('learning.json')).testResults.flatMap(item=>item.assertionResults);}
catch{/* An absent or partial report is scored as unverified. */}
const batch=await checkBatch(base,contents.keys());
const outcomes = cases.map(({file,type,needle,label})=>{
 const raw=contents.get(file);
 const lines=raw.split(/\r?\n/);
 const hits=type==='jest'?assertions.filter(x=>x.title===needle).map(x=>x.status==='passed')
  : type==='tap'?lines.filter(line=>line.includes(' - '+needle)&&/^(not )?ok /.test(line)).map(line=>line.startsWith('ok ')&&!/#\s*(SKIP|TODO)\b/i.test(line))
  : lines.filter(line=>line.replace('offline exercise,','offline media,').startsWith(needle)).map(()=>true);
 const passed=hits.length>0&&hits.every(Boolean);
 return {file,label,passed};
});
const count=outcomes.filter(item=>item.passed).length;
console.log('# 五十轮功能、代码和安全复查\n');
console.log('通过 '+count+' / 50。每项依据不同的测试断言或独立验证，跳过和缺少日志的项目不会计为通过。\n');
console.log('| 轮次 | 核对场景 | 结果 | 测试记录 |');
console.log('| --- | --- | --- | --- |');
for(const [i,item] of outcomes.entries()) console.log('| '+(i+1)+' | '+item.label+' | '+(item.passed?'通过':'未核实')+' | '+item.file+' |');
console.log('构建核对 · '+batch.message);
if(!batch.ok||count!==50||assertions.some(x=>x.status==='failed')||[...contents.values()].some(s=>/^not ok /m.test(s)))process.exitCode=1;
