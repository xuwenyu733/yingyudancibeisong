# 英语单词闯关 · 宠物小屋（yingyudancibeisong）

小学生和初中生可以按年级选词书，练习、复习单词，用学习积分装扮自己的 3D 宠物小屋。

[怎样练一个词、怎样看首答和记忆小测，以及如何复核排程](docs/学习机制与验收.md)

[本轮升级、旧档兼容和双端回归方法](docs/双端整改与验收-20261229.md)

[设备升级、录音盲听与无提示回访核对](docs/设备与教材复核-20261229.md)

## 模块速览

| 模块 | 是什么 | 端口 | 启动方式 |
|---|---|---|---|
| backend-English | 学习服务、账号、词库、复习排程和积分 | 3010 | 根目录 `npm run dev:server` |
| frontend-English | 电脑端网页 | 5174 | 根目录 `npm run dev:frontend` |
| admin-English | 运营后台 | 5181 | 根目录 `npm run dev:admin` |
| uniapp-English | 手机网页版 H5 | 5173 | 根目录 `npm --prefix uniapp-English run dev:h5` |
| uniapp-English | 微信小程序 | 由微信开发者工具预览 | 根目录 `npm run dev:mp`，在开发者工具中打开 `uniapp-English/dist/dev/mp-weixin` |
| uniapp-English | App（内嵌小屋） | 由 App 运行 | 根目录 `npm --prefix uniapp-English run build:app`，通过 HBuilderX 运行或签名打包 |
| pet-house | 完整版小屋（MySQL 存档） | 8899 | 双击 `pet-house\启动小屋.cmd` |
| archive/hamster-room | 小屋老原型（已归档） | 8766 | 双击其 `StartPreview.cmd` |

## 快速开始

在项目根目录用 `npm ci --prefix <模块目录>` 安装要运行的模块依赖，再按上表启动。例如学习后端使用 `npm ci --prefix backend-English`。
后端首次运行需初始化数据库。在 `backend-English` 目录配置 `DATABASE_URL`，创建空 SQLite 文件后，执行 `npm run prisma:generate` 和 `npx prisma migrate deploy`。

### 构建和体验入口

发布构建与开发服务分开。电脑网页版用 `npm --prefix frontend-English run build` 生成 `frontend-English/dist`，手机网页版用 `npm --prefix uniapp-English run build:h5` 生成 `uniapp-English/dist/build/h5`。用本机 HTTP 预览或 HTTPS 站点提供这些目录。

微信小程序发布构建使用 `npm --prefix uniapp-English run build:mp-weixin`，产物在 `uniapp-English/dist/build/mp-weixin`。App 的资源构建在 `uniapp-English/dist/build/app`，真机安装需要对应平台的签名包。小屋资源修改后可用 `npm --prefix uniapp-English run sync:room` 更新内嵌版，再构建 App。

使用英语学习账号进入小屋时，登录学习页并选择孩子档案，再打开「我的伙伴」进入自己的小屋。主题任务也可从学习结算页进入。独立小屋的本地试玩入口见下文。

### 家长提醒

- 家长点击「测试提醒」只会看到当前家庭的预览。预览不发送微信消息，不改变订阅授权，也不占用当天的提醒次数。手机上的时间是本机按家庭保存的备忘，不会改动服务端的发送时间。
- 发布前请核对 [儿童隐私与运维](docs/儿童隐私与运维.md)，包括家长授权、跨服务删除、数据保留、备份和恢复演练。
- 电脑和手机新建档案默认勾选「给复习留时间」，家长可关闭或随时调整。旧档案的原选择不变。另一台设备保存目标或切换教材后，家庭账号下的原首页可点「同步进度」，也可在前台等下一次约 20 秒的进度检查。
- 家庭提醒按北京时间检查全部孩子，当天还有孩子没练习时合并为一条，不在微信内容里写孩子名字。电脑和手机可同步设置每晚 19:00–21:00 的半小时时段。旧版手机本机时间仅作提示，家长重新选择后才会保存到家庭。启用开关和设置时间不会代替微信授权。
- 超级管理员可调用 `POST /api/reminders/run-check` 获取批量检查汇总。有自定义时间的家庭在到点后才符合条件。原有外部调度仍可使用；也可以在一台学习服务上设置 `REMINDER_DAILY_SCHEDULER=1`，北京时间 19:00 至 22:00 前每分钟检查，未自选时间的家庭默认 20:00 开始。服务内定时器默认关闭。仅正式微信账号、配置完整且获得订阅授权后才能真实发送，其他环境使用预览。发送结果不确定时不自动重发。

### 手机开发与回归

使用 Node.js 24 和锁文件执行 `npm ci --prefix uniapp-English`，再执行 `npm --prefix uniapp-English run type-check` 和对应平台构建。浏览器回归用根目录的 Playwright，见 [手机验收说明](qa/mobile/README.md)。工程未使用的旧版 uni-automator 和 Jest 27 不再随项目安装。

小程序调试工具从内存中的二维码图片读取内容。锁文件固定了修复版 HTTP 依赖。旧版图片工具只用于读取本地文件或字节，不要调用其远程网址读取接口。构建微信小程序后用 `node --test qa/mobile/mini-room.test.mjs` 检查页面方向、小屋入口和图片读取。

### 家长核验与数据清理

使用家庭账号时，换人、修改教材、目标和提醒需要再次核对家长密码。首次注册、绑定或旧版升级需由监护人阅读并确认保护规则。学习服务环境变量 `PRIVACY_ROOM_ORIGIN` 必须是可信小屋服务的完整源，开发机示例为 `http://127.0.0.1:8899`，正式环境使用 HTTPS。清理或调整小屋权限时，新版客户端只向学习服务提交家庭密码。两个服务通过限定孩子、限定操作、十秒内一次有效的授权核验。不要暴露本机开发端口。

请先读[隐私运维清单](docs/儿童隐私与运维.md)与[小屋删除验收](pet-house/backend/隐私与删除验收.md)。部署后在隔离环境设置 `QA_PRIVACY_ONLY=1` 运行 `node qa/check-browser-journeys.mjs`。这组测试会创建并删除合成家庭，不可连接实际业务数据库。

### 已有存档升级

1. 停止写入并备份学习 SQLite 和小屋 MySQL。SQLite 有 WAL 时，用 SQLite 的在线备份或 `VACUUM INTO`，或者在服务干净关闭后复制数据库与存在的日志文件。
2. 已在使用旧版、通过 `db push` 建库，并确认结构与 `202612100001_baseline` 对应的学习库，先执行 `npx prisma migrate resolve --applied 202612100001_baseline`。在 `backend-English` 目录中，全新库及已完成基线登记的旧库都需执行 `npx prisma migrate deploy` 和 `npm run prisma:generate`，再构建服务。学习库升级脚本用新增表和字段保留旧档案、单词和答题记录。
3. 在 `pet-house/backend` 目录安装依赖，设置现有的 `PET_ROOM_MYSQL_ADMIN_CONFIG`，按已有版本依次运行 `npm run migrate:learning-sync`、`npm run migrate:room-safety`、`npm run migrate:room-device` 与 `npm run migrate:room-privacy`，确保结构升级到 1.6.6。该管理员配置仅用于升级，日常启动继续用应用账户。
4. 旧小屋如果最初用过自定义学习接口地址，将**当时用于生成账号的完整地址**填写到 `PET_ROOM_LEARNING_IDENTITY_NAMESPACE`（包括原路径和原尾斜线）；本地默认值是 `http://127.0.0.1:3010/api`。以后只改 `PET_ROOM_LEARNING_API`，保持身份命名空间固定。
5. 对外分享时设置 `PET_ROOM_LEARNING_WEB_ORIGIN` 为学习网页版的 HTTPS 源地址。原四位装修码可继续使用，短码满后使用长分享编号。二维码和链接都会带用户回到学习站验证自己的孩子档案。

学习后端可用 `/api/health` 监测进程、`/api/ready` 检查数据库就绪，错误和慢请求日志带请求号。仓鼠屋用 `/api/v1/status` 检查服务状态。升级后先抽查原有孩子、两层房间、钱包和好友，再恢复对外访问。

### 主题课包和试用

在「我的伙伴」或进入小屋后的顶部打开「任务列表」。小学低年级、小学高年级和初中各有两项主题样板。点课包开始或继续学习，点「今日任务」中的任务直接练习或复习，完成后回到列表领取积分。短课复用「小小花园」和「校园科学小组」的词汇、音频和图像。选择「准备离线课」可保存按孩子签发的练习与课包音频，随后可以断网完成。恢复联网后原练习仍按当前孩子档案结算。浏览器离线缓存需要 HTTPS 或本地回环地址。

小屋英语任务支持原小屋场景和轻量模式，活动进度单独保存。完成任务后可做双语明信片，并保存到私人相册。第 7 天和第 30 天的小测与小屋情境实践分开统计。家长中心可以分别管理私聊与好友参观。暂停参观会取消现有邀请。

首次使用先联网，等「进入离线课」出现再断网。若看到「补齐音频和图片」，联网点一次即可保留原练习并补齐资源。日常人教教材练习只会预存当前一组中的部分或全部录音，受浏览器空间和省流设置影响。

本机测试可按 [手机测试版构建说明](tools/device-trial/README.md) 生成独立安卓 APK、手机网页和 Xcode 工程。测试档案仅保存在本机，使用独立包名和签名。正式 App 的账号、发布和签名流程保持独立。

原生 App 通过 `npm --prefix uniapp-English run build:app` 把教材及内置练习的单词和例句打进应用，共约 54.3 MiB 未压缩资源，仅供已取得的练习使用。构建完成后在项目根目录运行 `node --test qa/native-app-package.test.mjs` 校验每段录音。新教材中尚未随包提供的录音需要联网。微信小程序随包提供主题课素材。学习教材时，它通过 Wi-Fi 预存本组单词和例句。使用移动数据时，可点「准备录音」。小程序只清理自己的录音目录，最多保留 100 段教材录音。

在电脑和手机网页上开始教材练习后，看到「本组录音可离线听」再断网。若只保存了部分录音，联网后可点「补齐录音」。浏览器写入后会读回校验，优先播放内容完整的本地副本。浏览器报告写入成功却无法读回，或播放器拒绝已校验的本地音频时，还会尝试在本机数据库保留备用录音。两个存储区各自最多 100 段，只按教材录音内容标识，不保存家庭档案或孩子答题记录。切换设备、清理浏览器数据或系统回收存储后，需要重新准备。没有网络时，从首页选择当前孩子已保存的练习，可以从第一题或原进度继续。新开一组仍需联网。

首页进入「复习学过的单词」，选词书和单元。可遮住英文或中文，点卡片核对，再点盖住。遮住英文时，翻开后才能听该词。单纯翻卡不会提交成绩。家长周报的「生成分享海报」只展示练习量和天数。「生成家庭海报」包含孩子昵称、正确率和具体错词，请留给家人查看。

本机试玩可选配只读录音服务。构建 PC、H5 前设置 `WQ_LOCAL_VOICE_PORT=5215`，运行 `node packages/offline-audio/serve.mjs 5215`。仅本机 HTTP 回环地址 `127.0.0.1` 可用，供无法播放缓存录音的浏览器使用。普通网站默认关闭，独立手机不依赖电脑的录音服务。更新主题录音时同步两端资源和 `packages/offline-audio/clips.json` 中的 SHA-256 前 24 位。

参见 [课包、试用和复查手册](qa/README.md)。

### 内容和家长设置

- 一至九年级可在家长中心选择教材，按孩子设置每日 1～30 个新词。可选「给复习留时间」，首页会按复习量推荐今天的新词数，默认关闭。详见[分册清单、教材来源与复习规则](docs/人教版分册题库.md)。
- 「今日冒险」提供复习已学单词、听写、听音拼词和每单元一次的测试。全部单元开放，保留历史订单供核对。原演示书按年级和册别对应到新目录，原学习记录保留。自编主题课包仍可选。
- 家长中心可用家庭账号和密码生成一次性恢复码。密码重置后会撤销旧学习会话，原档案保留。请在忘记密码前保存恢复码。
- 启用新版小屋数据表后，孩子的自由私聊默认关闭，两个家庭都可在家长中心授权。好友与参观不需要开启私聊。运营人员可用本机 MySQL 管理配置执行 `npm run moderate:chat -- pending`，查看待办编号。用 `npm run moderate:chat -- inspect <消息编号>` 查看对应举报，用 `npm run moderate:chat -- resolve <消息编号> reviewed` 或 `dismissed` 更新结果。结案前设置 `PET_ROOM_MODERATOR_ID`，系统会保存处理人员和时间。

正式网页可以创建家庭账号并登录。已有体验或微信档案可在家长中心的「换设备时如何找回档案」绑定家庭账号。

跨站部署学习网页时，将电脑、手机和后台的站点来源逐一填入学习后端的 `CORS_ORIGINS`。同源部署时可以留空。

正式环境配置微信商户后须提供平台公钥、商户私钥、API v3 密钥及 HTTPS 通知地址。学习站可独立运行，微信支付未配置时购买入口返回不可用。

## 完整版小屋怎么跑

1. 本机装好 MySQL 并启动服务
2. 改 `pet-house/backend/app.local.json` 的账号密码（此文件不上传 GitHub）
3. 双击 `pet-house\启动小屋.cmd`
4. 打开 http://127.0.0.1:8899/?storage=mysql
   （不想连数据库也能玩：?storage=local）

## 运营后台账号（仅本地）

`admin / Admin123!`（普通管理员）　`superadmin / SuperAdmin123!`（全部权限+审计）

生产环境拒绝这两组体验密码。首次初始化生产库时用 `BOOTSTRAP_ADMIN_USERNAME` 和 `BOOTSTRAP_ADMIN_PASSWORD` 设置管理员。初始管理员、新建账号和密码重设均要求 15 至 128 个字符的独立密码。已有正式账号仍能用原密码登录，改密后需重新登录。若从本机迁移了一份还在使用体验密码的旧库，可以用现有超级管理员的用户名配置同一组变量，将体验密码替换为新密码。启动并验证新密码后，移除初始化变量。

## 常见问题

- 网页接口报错 → 先确认后端 3010 已启动，并用 localhost 访问
- App 里还是旧小屋 → 用 HBuilderX 重新打包安装

## 家庭复习和教材校对

孩子可以从「今日冒险 → 复习学过的单词」进入词义寻宝。当前分组中至少有两个能区分的英文和中文释义时才显示入口。每次最多四个词，选对后能听例句。答错后可以再试，最后可以只练选错过的词。这是随手练习，退出时不保留游戏进度，也不发积分或修改复习安排。

教师校对使用本机已构建的教材副本。先运行 `npm --prefix backend-English run build`，再在仓库根目录运行 `npm run review:teacher`，打开桌面新生成目录里的 `教材校对.html`。可以用 `npm run review:teacher -- --out=目标目录` 指定一个新目录。打开和移动文件夹时保留旁边的 audio 目录。校对记录保存在当前浏览器中，结束前请导出 JSON，便于换设备或交给编辑。导入会核对每条内容的版本，保留本机原有意见。工具不连接家庭数据库，改题仍由编辑复核后操作。

## 正式版本构建检查

在仓库根目录运行 `npm run check:release` 可以一次检查四端的生产构建参数。也可以只执行目标端的命令。

| 平台 | 构建命令 |
| --- | --- |
| 电脑网页 | `npm --prefix frontend-English run build:release` |
| 手机网页 | `npm --prefix uniapp-English run build:h5:release` |
| App 资源 | `npm --prefix uniapp-English run build:app:release` |
| 微信小程序 | `npm --prefix uniapp-English run build:mp-weixin:release` |

正式版本需要配置 HTTPS 学习服务 `VITE_API_BASE`。网页和小程序还需配置 `VITE_ROOM_URL`，App 需配置 `VITE_ROOM_API_BASE`。发布网页前要取消本机录音端口 `WQ_LOCAL_VOICE_PORT`。App 和小程序分别使用自己的应用 ID。预检查只判断配置格式和是否缺项，不代表域名、签名、备案或真机访问已经验证。普通本机试玩构建继续使用原有命令。
