# 英语单词闯关 · 宠物小屋（yingyudancibeisong）

小学生和初中生可以按年级选词书，练习、复习单词，用学习积分装扮自己的 3D 宠物小屋。

[怎样练一个词、怎样看首答和记忆小测，以及如何复核排程](docs/学习机制与验收.md)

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
- 批量检查保留 `POST /api/reminders/run-check`，需要以超级管理员身份调用。它只返回汇总数量。生产环境还要配置微信订阅模板和服务端定时调用，取得家长订阅授权后才能发出提醒。发送结果不确定时不会自动重复发送。

### 手机开发与回归

使用 Node.js 24 和锁文件执行 `npm ci --prefix uniapp-English`，再执行 `npm --prefix uniapp-English run type-check` 和对应平台构建。浏览器回归用根目录的 Playwright，见 [手机验收说明](qa/mobile/README.md)。工程未使用的旧版 uni-automator 和 Jest 27 不再随项目安装。

小程序调试工具从内存中的二维码图片读取内容。锁文件固定了修复版 HTTP 依赖。旧版图片工具只用于读取本地文件或字节，不要调用其远程网址读取接口。构建微信小程序后用 `node --test qa/mobile/mini-room.test.mjs` 检查页面方向、小屋入口和图片读取。

### 已有存档升级

1. 停止写入并备份学习 SQLite 和小屋 MySQL。SQLite 有 WAL 时，用 SQLite 的在线备份或 `VACUUM INTO`，或者在服务干净关闭后复制数据库与存在的日志文件。
2. 已在使用旧版、通过 `db push` 建库，并确认结构与 `202612100001_baseline` 对应的学习库，先执行 `npx prisma migrate resolve --applied 202612100001_baseline`。全新库直接执行 `npx prisma migrate deploy`。学习库升级脚本用新增表和字段保留旧档案、单词和答题记录。
3. 在 `pet-house/backend` 目录安装依赖，设置现有的 `PET_ROOM_MYSQL_ADMIN_CONFIG`，运行 `npm run migrate:learning-sync` 与 `npm run migrate:room-safety`。该管理员配置仅用于升级，日常启动继续用应用账户。
4. 旧小屋如果最初用过自定义学习接口地址，将**当时用于生成账号的完整地址**填写到 `PET_ROOM_LEARNING_IDENTITY_NAMESPACE`（包括原路径和原尾斜线）；本地默认值是 `http://127.0.0.1:3010/api`。以后只改 `PET_ROOM_LEARNING_API`，保持身份命名空间固定。
5. 对外分享时设置 `PET_ROOM_LEARNING_WEB_ORIGIN` 为学习网页版的 HTTPS 源地址。原四位装修码可继续使用，短码满后使用长分享编号。二维码和链接都会带用户回到学习站验证自己的孩子档案。

学习后端可用 `/api/health` 监测进程、`/api/ready` 检查数据库就绪，错误和慢请求日志带请求号。仓鼠屋用 `/api/v1/status` 检查服务状态。升级后先抽查原有孩子、两层房间、钱包和好友，再恢复对外访问。

### 主题课包和试用

小学低年级、小学高年级和初中首页各有两项主题样板。短课复用「小小花园」和「校园科学小组」的词汇、音频和图像。选择「准备离线课」可保存按孩子签发的练习与课包音频，随后可以断网完成。恢复联网后原练习仍按当前孩子档案结算。浏览器离线缓存需要 HTTPS 或本地回环地址。

小屋英语任务支持原小屋场景和轻量模式，活动进度单独保存。完成任务后可做双语明信片，并保存到私人相册。第 7 天和第 30 天的小测与小屋情境实践分开统计。家长中心可以分别管理私聊与好友参观。暂停参观会取消现有邀请。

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

生产环境拒绝这两组体验密码。首次初始化生产库时用 `BOOTSTRAP_ADMIN_USERNAME` 和 `BOOTSTRAP_ADMIN_PASSWORD` 设置管理员。若从本机迁移了一份还在使用体验密码的旧库，可以用现有超级管理员的用户名配置同一组变量，将体验密码替换为新密码。启动并验证新密码后，移除初始化变量。

## 常见问题

- 网页接口报错 → 先确认后端 3010 已启动，并用 localhost 访问
- App 里还是旧小屋 → 用 HBuilderX 重新打包安装
