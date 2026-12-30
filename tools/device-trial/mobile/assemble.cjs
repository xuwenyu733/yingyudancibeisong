const fs=require('fs'),path=require('path');
const {rooted,local}=require('../base.cjs');
const cp=(a,b)=>fs.cpSync(rooted(a),local(b),{recursive:true,force:true});
const app=local('app-src/uniapp-English');
const file=s=>path.join(app,s);
const trialVersion=fs.readFileSync(local('android/AndroidManifest.xml'),'utf8').match(/android:versionName="([a-zA-Z0-9.-]+)"/)?.[1];
if(!trialVersion)throw Error('Expected a version in the device manifest');
fs.mkdirSync(app,{recursive:true});
for(const name of ['src','scripts','index.html','tsconfig.json','shims-uni.d.ts','vite.config.ts','package.json'])cp('uniapp-English/'+name,'app-src/uniapp-English/'+name);
fs.cpSync(rooted('pet-house/source-connected'),local('app-src/pet-house/source-connected'),{
  recursive:true,filter:name=>!['node_modules','tests','.git','coverage'].includes(path.basename(name)),
});
for(const name of ['design-system','learning-core','contracts','offline-audio'])cp('packages/'+name,'app-src/packages/'+name);
function edit(name,fn) {
 const dest=file(name);const text=fs.readFileSync(dest,'utf-8').replace(/\r\n/g,'\n');
 const next=fn(text);
 if(text===next)throw Error('Expected trial integration point not found in '+name);
 fs.writeFileSync(dest,next);
}
fs.copyFileSync(local('mobile/phone-client.ts'),file('src/api/phone-client.ts'));
edit('src/api/http.ts',s=>"import {studyOnDevice} from './phone-client';\n"+s
 .replace(/function resolveApiBase\(\)[\s\S]*?export const BASE_URL = resolveApiBase\(\);/,"export const BASE_URL = location.origin + '/api';")
 .replace('uni.request({','studyOnDevice({').replace('网络连接失败，请检查网络后重试。','本机存储暂时无法使用，请稍后重试。'));
// The two Android editions must use the same guarded room and study Back action.
edit('src/main.ts',s=>{
 const marker="if (import.meta.env.VITE_PAIRED_LAN === '1') {";
 if(!s.includes(marker) || !s.includes('wordQuestGoBack'))throw Error('Android navigation hook missing');
 return s.replace('startLearningShell();','')
   .replace('import { startLearningShell } from "./utils/learning-shell";','')
   .replace(marker,'{');
});
edit('src/pages/auth/login.vue',s=>s.replace(/<view ref="familyForm" class="family-form">[\s\S]*?<\/view>\n      <\/template>/,`<view ref="familyForm" class="family-form">
        <button class="btn full" :disabled="loading" @click="login(false,true)">{{loading ? '正在打开学习档案…' : '开始本机体验'}}</button>
        <text class="muted" style="display:block;grid-column:1/-1;text-align:center;font-size:14px;line-height:1.65">无需账号，学习进度只保存在当前设备。<br/>本机体验 · ${trialVersion}</text>
      </view>
      </template>`)
 .replace('请用昵称。本机体验仅限个人设备和虚构资料。','首次使用，请和家长一起建立学习档案。'));
fs.copyFileSync(local('mobile/export-study.ts'),file('src/utils/export-study.ts'));
edit('src/pages/parent/index.vue',s=>s
 .replace('<script setup lang="ts">', `<script setup lang="ts">
import { useTrialExport } from "../../utils/export-study";
const { passcode, repeatPasscode, exportStudy, exporting, exportMessage, clearExport, sharingStudy, saveAgain, savedName, unfinished } = useTrialExport(() => scope,id=>{const b=books.value.find(book=>book.id===id);return b?bookLabel(b):'词书 '+id});`)
 .replace('if (choosingArchive() && document.hidden', 'if ((sharingStudy() || choosingArchive()) && document.hidden')
 .replace('function leaveParent() {','function leaveParent() {\n  clearExport();')
 .replace('<PrivacyCenter ref=', '<PrivacyCenter local-only ref=')
 .replace('const scope = useGuardianPage(() => {','const scope = useGuardianPage(() => {\n  clearExport();')
 .replace(/    <view class="card family-practice">\n      <button class="btn btn-line" [^\n]*showBind[^]*?(?=    <button class="btn btn-line logout")/,`    <view class="card family-practice">
      <text class="tip-title">本机档案 · ${trialVersion}</text>
      <text class="muted">学习记录和小屋仅在这台设备上保存。卸载或清除应用数据会删除记录。测试版不连接线上账号或好友。</text>
      <text class="muted">换到联机版时，先完成手上的练习，再为每个孩子单独导出。积分、测验、小屋和照片仍留在这里。</text>
      <text class="muted">迁移文件将加密。用独立口令，切勿使用家庭密码。口令丢失后请在原设备重新导出。</text>
      <input class="field" v-model="passcode" password maxlength="128" placeholder="设置迁移口令，至少 10 位" aria-label="设置迁移口令" />
      <input class="field" v-model="repeatPasscode" password maxlength="128" placeholder="再次输入迁移口令" aria-label="重复迁移口令" />
      <button class="btn btn-line" :disabled="exporting" @click="exportStudy">导出学习记录</button>
      <text v-if="exportMessage" role="status" class="muted">{{ exportMessage }}</text>
      <button v-if="unfinished" class="btn btn-line" :disabled="exporting" @click="goHome">返回首页继续未完成的练习</button>
      <button v-if="savedName" class="btn btn-line" :disabled="exporting" @click="saveAgain">重新保存刚才的加密文件</button>
    </view>
`).replaceAll('退出登录','返回开始页'));
edit('src/pages/home/index.vue',s=>s.replace(/  if \(navigator\.onLine === false\) \{[^]*?\n  \}\n/,''));
edit('src/utils/room-bridge.ts',s=>"import { request } from '../api/http';\n"+s.replace(/export function resolveRoomBase\(\): string \{[^]*?\n\}/,"export function resolveRoomBase(): string { return location.origin + '/room/index.html'; }")
 .replace(/export async function buildAuthenticatedRoomUrl[^]*?(?=\/\*\* Only the room page owns this lock)/,fs.readFileSync(local('mobile/phone-room.ts'),'utf-8')+'\n'));
edit('src/pages/room/index.vue',s=>s.replaceAll('正在连接你的小屋…','正在打开你的小屋…').replace('重新连接','重新打开'));
edit('../packages/learning-core/room-lesson.ts',s=>s.replace('本机已存，待同步','任务已记在这台设备')
  .replace('已同步到周报','已记入本机周报'));
edit('../packages/learning-core/browser-audio.ts',s=>s.replaceAll('window.navigator?.onLine === false','false').replaceAll('window.navigator.onLine === false','false').replaceAll('window.navigator.onLine !== false','true')
 .replace('if (cacheFirst || (offline &&','if ((cacheFirst && new URL(word.audioUrl, window.location.href).origin!==location.origin) || (offline &&'));
edit('src/utils/audio.ts',s=>"import {groupClips as installedClips} from './browser-audio';\n"+s.replace('return prepareBrowserAudio(words, BASE_URL, report, manual);',`const n=installedClips(words).length;
  if(n)report?.({state:'ready',total:n,saved:n});
  return undefined;`));


edit('src/utils/course-packs.ts',s=>s.replace('return offlineMediaReady(courseMedia(pack, receipt));','return !!receipt?.sessionId;').replace('await downloadMedia(courseMedia(pack, receipt));',`const files=assetsForCourse(pack).map(courseAssetUrl);
  await Promise.all(files.map(async url=>{const r=await fetch(url);if(!r.ok||!(await r.arrayBuffer()).byteLength)throw new Error("课包资源暂时无法打开，请重新试一次。");}));`));
edit('src/components/CoursePacks.vue',s=>s.replace('可离线学习 · 答案联网后补交','练习已备好 · 进度保存在当前设备').replace('进入离线课','进入本课').replace('准备离线课','备好练习').replace('检查离线课','检查练习').replace('联网后可以补齐音频和图片','请重新检查音频和图片'));
edit('../packages/learning-core/course-shelf.ts',s=>s.replace('这节课已存好，可以断网学习','练习已准备好，随时可以开始'));
edit('../packages/learning-core/learning-copy.ts',s=>s.replace("'本组录音可离线听'","(location.hostname==='appassets.androidplatform.net'||location.hostname==='127.0.0.1'?'本组录音可离线听':'本组配套录音')"));
edit('src/components/TaskBoard.vue',s=>s.replace('已准备好的离线课可以继续学','已准备好的练习可以继续'));

edit('../packages/learning-core/learning-copy.ts',s=>s.replace("'本组录音已保存'","(location.hostname==='appassets.androidplatform.net'||location.hostname==='127.0.0.1'?'本组录音已保存':'可以稍后再试')"));

// Adapt multiple integration points per module. A successful replacement
// elsewhere in a file must not mask a missing local route or privacy control.
const required=[
 ['src/api/http.ts',["export const BASE_URL = location.origin + '/api'",'studyOnDevice({']],
 ['src/main.ts',['wordQuestGoBack:']],
 ['src/pages/auth/login.vue',['开始本机体验','无需账号',trialVersion]],
 ['src/pages/parent/index.vue',['<PrivacyCenter local-only','导出学习记录','重新保存刚才的加密文件','clearExport();','(sharingStudy() || choosingArchive()) && document.hidden','返回开始页',trialVersion]],
 ['src/utils/room-bridge.ts',["location.origin + '/room/index.html'","questTrialDisplay"]],
 ['src/pages/room/index.vue',['正在打开你的小屋…','重新打开']],
 ['src/utils/audio.ts',['installedClips(words)']],
 ['src/utils/course-packs.ts',['const files=assetsForCourse(pack).map(courseAssetUrl)','return !!receipt?.sessionId;']],
 ['../packages/learning-core/room-lesson.ts',['任务已记在这台设备','已记入本机周报']],
];
for (const [name,markers] of required) {
 const contents=fs.readFileSync(file(name),'utf8');
 for(const label of markers)if(!contents.includes(label))throw Error('Offline integration missing in '+name+' ('+label+')');
}
require('./stage-text.cjs').prepareTextInputs(local('app-src'));
if(!fs.existsSync(file('node_modules')))fs.symlinkSync(rooted('uniapp-English/node_modules'),file('node_modules'),process.platform==='win32'?'junction':'dir');
