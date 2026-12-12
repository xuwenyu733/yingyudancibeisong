# 单词闯关架构与回归指南

本次变更保留学习服务、小屋服务和现有数据库的独立边界。学习服务负责家庭、档案、练习结算与复习排程。小屋服务根据学习身份签发一次性凭据，负责家具、来访、作品和小屋积分入账。

## 代码位置和约束

| 维护内容 | 从这里开始 | 回归重点 |
| --- | --- | --- |
| PC、手机网页、微信与 App 的共用学习规则 | `packages/learning-core`、`packages/contracts/api.ts` | 两端保留原导入入口，存储、网络、音频与响应式能力由 `@client` 适配。切换家庭和孩子时，过期响应不得改变新会话 |
| 首页与分龄配色 | `packages/design-system`、`packages/learning-core/today-plan.ts` | 小学一至三年级、四至六年级、初中分别使用三套首页配色。复习、续答、等待同步、首次学习和完成状态分别显示 |
| 出题与查询 | `backend-English/src/study/exercise-plan.ts`、`study-queries.ts` | 检查到期词、退役词、同序单元和上海日期边界。数据库升级只增加四个索引 |
| 小屋构建 | `uniapp-English/scripts/room-assets.mjs`、`pet-house/backend/server/rule-package.mjs` | Web 小屋源码统一放在 `pet-house/source-connected`。App 直接从这里生成，服务端规则在构建时收集依赖并校验内容。不要直接编辑生成目录 |
| 3D 运行 | `pet-actor.mjs`、`navigation.mjs`、`frame-systems.mjs`、`room-backups.mjs` | 移动家具或换楼后，路径缓存必须按实际边界和障碍物重算。后台暂停、减少动态效果和图形上下文恢复需回归 |
| 好友临场互动 | 两端的 `visit-notices.mjs` 和服务端 `visit-runtime.mjs` | 短期单次票据绑定请求来源。只发送刷新提示，权限、位置、座位和动作仍以服务端复核的快照为准。断开连接时继续轮询 |
| 入屋和学习积分 | `room-entry-service.mjs`、`economic-authority.mjs` | 先核验孩子，读取积分流水的等待预算为 650 毫秒。发生超时或仍有未处理分页时提示下次入屋再核对。已开始的数据库事务按原流程提交或回滚。不要在房间载入后使用过期版本覆盖存档 |
| 生活英语 | `room-language-lesson.mjs`、`room-language-scene.js`、`context-evidence.dto.ts` | 新活动需同步题目、素材、客户端活动清单和后端步骤。首答、提示和完成分别记入周报，小屋练习不重复发学习积分 |

## 构建和校验

在各应用已根据各自锁文件安装依赖的工作区运行。主项目的持续集成配置见 `.github/workflows/project-checks.yml`。

```powershell
npm --prefix pet-house/backend run build:rules
npm --prefix uniapp-English run sync:room
npm run verify:core
npm --prefix backend-English run build
npm --prefix frontend-English run build
npm --prefix admin-English run build
npm --prefix uniapp-English run build:h5
npm --prefix uniapp-English run build:mp-weixin
npm --prefix uniapp-English run build:app
node qa/check-mini-package.mjs uniapp-English/dist/build/mp-weixin
node --test qa/native-app-package.test.mjs qa/mobile/mini-room.test.mjs
node qa/check-learning-migration.mjs
npm --prefix backend-English run test:e2e -- --runInBand
npm --prefix pet-house/source-connected test
npm --prefix pet-house/backend test
```

修改小屋规则后重新构建规则包和 App，避免版本不匹配。小程序构建将共用业务模块分到 `shared`，避免平台适配函数和框架包互相引用。App 导出目录为 `uniapp-English/dist/build/app`，微信目录为 `uniapp-English/dist/build/mp-weixin`。浏览器和 App 使用的接口地址应由目标环境的构建变量提供。

## 发布与回退

1. 使用与试玩不同的端口及独立 MySQL 测试实例。对照原存档副本运行迁移，检查档案、原始积分和相册。涉及账号、积分和真实写入的回归仅使用隔离家庭。
2. 核对学习服务、房间服务和浏览器的允许来源，保持原身份命名空间、学习数据库、密钥和小屋数据库目录不变。对 SQLite 运行 Prisma 的已审阅迁移，保留升级前备份。
3. 先验证候选构建，再切换静态入口和离线缓存清单。保留旧版本的带哈希资源，给已打开的页面正常退出和重载的机会。
4. 回退时切回同一批次的旧网页入口和服务程序。新索引与旧程序兼容。避免以旧库覆盖回退前已新增的学习记录。
5. 本机验证范围之外，签名安装、真实手机的后台与图形恢复、微信正式授权、支付、外网并发和学生试用分别验收。
