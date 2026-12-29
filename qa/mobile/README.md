# App 与手机端回归验收

验收覆盖原生 App+、手机网页、微信小程序、学习后端及小屋。每个场景要有执行结果和来源。发现缺陷时保留当时的结果，修复后再登记复测。小屏、横竖屏、键盘、听力中断、无网、跨设备结算、家长权限和构建校验均单独计数。最终体验由签名产物和实际真机、实际试用确认。

## 可复跑检查

- 运行 `node --test qa/mobile/practice-time.test.mjs qa/mobile/browser-audio-rescue.test.mjs` 验证练习计时、录音长度与摘要、缓存异常及读取恢复。浏览器可用后运行 `node --test qa/mobile/offline-audio-browser.test.mjs`，强制普通缓存写满，刷新后断网，用真实的 IndexedDB 完成单词慢速播放与例句播放。浏览器结束事件不能替代真机扬声器和教学听校。
- 运行 `node --test qa/mobile/profile-continuity.test.mjs`，在电脑和手机网页的生产构建上用模拟计时验证答题过程中切换孩子。原孩子 7.4 秒和 2.9 秒的练习合计提交 10 秒，中间 240 秒不计入。


- 手机网页执行 `node qa/mobile/h5-viewport.mjs uniapp-English/dist/build/h5 --interface`，电脑版执行 `node qa/mobile/h5-viewport.mjs frontend-English/dist --interface --desktop`。用独立档案检查跨单元地图、清除筛选、家长入口、遮住中文后逐词核对、昵称头像，以及手机商品插图和任务断网重试。设置 `QA_H5_ENGINE=webkit` 可用另一浏览器引擎复查。

- `node --test qa/mobile/room-entry.test.mjs` 检查入屋凭据、网关异常、跨孩子切换及微信 HTTPS 业务地址。
- `node qa/mobile/h5-viewport.mjs uniapp-English/dist/build/h5` 用实际 Chromium 做页面尺寸、触控、导航和键盘检查。设置 `QA_CHROMIUM_EXECUTABLE` 可使用本机 Edge。测试请求由独立夹具处理。
- 在 `uniapp-English` 运行 `npm run build:app` 构建 App+ 资源。回项目根目录运行 `node --test qa/native-app-package.test.mjs` 检查本地小屋入口、音频和实际生成的 Android 权限清单。
- 正式 App 资源通过 `npm run build:app:release` 开始构建。为 App 设置正式的 HTTPS 学习接口、小屋接口和已注册 DCloud 应用 ID。使用签名安装包验证 Android 和 iOS。微信小程序还需要实际的小程序 ID、合法请求域名和小屋业务域名。
- 有益的学习指标是首次任务独立完成率、隔天回想及第 7 天、第 30 天记忆表现。试用步骤见 [主题课包与试用](../README.md)。

## 入口与恢复复查

- `node qa/mobile/h5-viewport.mjs <H5构建目录> --recovery` 验证家长切换后旧请求无效和周报重试。`--room-outbox` 验证小屋成绩队列对跨孩子补交、终止错误和网络恢复的处理。
- `node qa/mobile/h5-viewport.mjs <H5构建目录> --learning-closeout` 验证首答、提示、自主改正、隔天入口和跨家庭的复盘隔离。
- 设置 `QA_H5_POCKET_RECOVERY=1` 和 `QA_H5_VIEWPORT_CASE=new-pocket` 只运行积分和初次建档案例。真实 API 联调设置 `QA_FIRST_PROFILE_TEST=1`，可以验证后端已保存但响应丢失时是否只留一份档案。
- 已安装 Playwright WebKit 时，可设置 `QA_H5_ENGINE=webkit` 或在真实 API 联调设置 `QA_JOURNEY_ENGINE=webkit`。这是桌面环境的浏览器引擎复核。实体 iOS WebView、音频和无障碍按真机项目验收。

## 台账证据

在同一份已提交的代码、同一套构建产物下执行下列步骤。构建编号应能对应归档的制品。批次清单核对提交号和结果文件，不能代替核对实际安装包。

1. 从仓库根目录运行 `node qa/evidence-batch.mjs start <全新空目录> <构建编号>`。
2. 把本次测试的下表文件直接输出到该目录。额外的视口报告以 `h5-*.json` 命名。若有真机验收，另写 `physical.json`。每条记录应能核对构建、设备、日期、复核人和证据。没有真机记录时保留待验证状态。
3. 完成所有测试后执行 `node qa/evidence-batch.mjs seal <目录>`，再执行 `node qa/mobile/build-round-ledger.mjs <目录>` 输出完整台账。场景按实际数量显示，同一场景复跑只计一次，保留本批最严重的结果。
4. 结果不完整、文件被替换或测试失败时检查原始记录。修复后用新目录再验，保留上次证据。命令成功也要查看台账中的待外部条件项。

| 文件 | 来源 |
| --- | --- |
| `mobile-contracts.json` | Node 测试 `qa/mobile/room-entry.test.mjs` 和 `qa/pilot.test.mjs` |
| `learning.json` | 学习后端 Jest 端到端测试的 JSON 输出 |
| `h5-viewport.json` | H5 真浏览器布局与行为检查 |
| `native-app.json` | 实际 App+ 构建产物检查 |
| `mini-app.json` | `qa/mobile/mini-room.test.mjs` 读取实际微信小程序产物 |
| `room-backend.json` | 隔离 MySQL 的小屋服务端测试 |
| `room-client.json` | 小屋前端、触控和 WebGL 测试 |

Node 测试可用 `node --test --test-reporter=./qa/mobile/record-test-results.mjs <测试文件>` 保存结果。Windows 使用本机 Edge 时设置 `PET_ROOM_CHROMIUM_EXECUTABLE`。小屋真实数据库集成测试需要独立环回 MySQL 和相应集成测试环境变量，参照项目工作流。缺少运行结果的行显示缺少记录。签名、真机、正式微信环境和试用的 32 项另行保留。
