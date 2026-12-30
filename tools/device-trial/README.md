# 单词闯关手机测试版

Windows 可构建离线 APK、iPhone 网页和 Xcode 工程。macOS 可构建网页和 Xcode 工程，并运行 iPhone 与 iPad 模拟器检查。正式 App、手机网页和小程序仍按各自的发布流程构建。

## 能试什么

本机档案、教材学习、错词复习、听写、单元测试、家长页和 3D 小屋都可以试用。安卓 APK 内置单词和例句录音。设备需要较新的系统 WebView。小屋需要 WebGL 2，图形不可用时可以继续轻量学习。网页只适合在受信任的测试网络或独立的 HTTPS 站点试用，首次打开需要加载资源。

- 这是独立的个人试用空间，仅使用昵称。进度、照片与积分都在当前设备。卸载、清除数据、换浏览器或更换网页来源后可能无法继续使用原档案。用同一个包名和同一把测试密钥进行覆盖升级，不要先卸载。
- 不接正式账号、线上好友、跨设备同步和公开展厅。内置 Worker 仅适用于单设备模拟，不能作为网络服务对外提供认证或结算。不要在同一来源放置第三方脚本、家庭资料或正式服务。
- iPhone 使用网页时，在 Safari 中打开受信任的试用地址，先添加到主屏幕，再从图标建档。原生安装仍需在 Mac 上用 Xcode 和自己的团队签名。Windows 构建只生成 Xcode 源码包。

## 把旧档案带到家庭联机版

新版导出需要家长设置一个至少 10 位的独立迁移口令。使用系统支持的 Web Crypto 在本机加密，不能加密时不会导出明文。请将文件与口令分开保存，导入完成后及时清理副本。文件不包含自动销毁机制。忘记口令需回到原设备重新导出。旧版未加密文件依然可导入，界面会提示谨慎保管。

先保留旧版，用同一应用标识和签名覆盖升级。验证原孩子和小屋后，在原设备逐个选择孩子，从家长中心点「导出学习记录」。导出文件包含昵称、教材、每日目标和已结算单词的记忆状态，需由家长保管。原网页须沿用浏览器和原网址。原应用卸载后无法从一份空白的新安装找回数据。

在[家庭联机版](../family-lan/README.md)用家庭账号登录，建档页或家长中心可选择文件并再次确认家庭账号。每次新迁移都另建孩子。同一份文件重试不会重复建档。旧积分、测验、未完成的题、小屋和相册仍在旧设备。请保留旧应用。

## 从干净的检出构建

使用 Node.js 24 和 Python 3。构建安卓包另需 Windows、JDK 17、Android SDK Platform 35 及 Build Tools 35.0.0。安卓构建时把 `ANDROID_HOME` 指向 SDK。请使用独立的工作副本，留足临时空间。在项目根目录运行下列命令，macOS 将最后一行改为 `npm --prefix tools/device-trial run build:ios`。任一步出错都先停下检查。

```powershell
npm ci --prefix backend-English
npm ci --prefix uniapp-English
npm ci --prefix tools/device-trial --ignore-scripts
npm --prefix backend-English run prisma:generate
npm --prefix backend-English run build
npm --prefix uniapp-English run build:app
node --test qa/native-app-package.test.mjs
npm --prefix tools/device-trial run build
```

按平台可将最后一行换成 `npm --prefix tools/device-trial run build:web`、`build:ios` 或 `build:android`。网页与苹果源码包无需安卓签名资料。每次构建都重新编译学习后端。全平台模式会保留已成功的产物，任何平台失败均以非零状态结束，确认交付前请检查 `delivery/build-info.json` 中的失败列表、版本和校验值。若源码有未提交改动，`modified` 会为真，提交号只能作为基线。

试用包在自己的临时目录中编译教材模块，生成小屋和资源指纹，并从教材录音分块逐段校验和提取 MP3。它不读取正在被其他任务重建的 App 输出目录。普通 App 仍单独执行 `build:app` 和资源检查。

构建器每次在 `tools/device-trial/output/trial-*/` 创建独立目录。它在新建的空 SQLite 文件执行迁移，只写入课程和商品数据，核实没有学生、家庭、管理员和答题记录。脚本在本次构建目录内组装练习页面，使用共享的课程、判题、复习和积分逻辑，单独打包本机数据层。不要将个人数据库放进构建目录。

测试密钥默认保存在 `tools/device-trial/signing/`。可通过 `WQ_TRIAL_SIGNING_DIR` 指定受保护、仅自己可访问的目录。该目录内的文件应一起妥善保管，切勿上传。这个签名只供试用。

产物位于构建目录的 `delivery` 下。

- `Android/WordQuest-Android.apk` 及 `Android/SHA256.txt`。构建时校验签名、ZIP 完整性、对齐和每一段录音的摘要。
- `iPhone/WordQuest-Web.zip` 含独立手机网页。要用独立的站点根目录提供静态资源，为 JS 和 MJS 返回正确的 MIME 类型，支持 MP3 的字节范围请求。不要从文件管理器直接打开 HTML。
- `iPhone/WordQuest-Xcode.zip` 含工程和与 APK 相同的课程资源。见压缩包内的 README。

## 设备复测

安卓本机版与家庭联机版只在用户选择的保存位置写入导出文件。写入并关闭之后会尝试回读本次副本。只写网盘或回读超时会提示尚未核对，内容不完整时请保留原件，改用本机下载文件夹重新导出。联机版打包时需要仓库中的 `tools/device-trial/android/ExportCopy.java`。两个版本的应用 ID 和档案仍然独立。

苹果分享面板关闭时会移除中转文件。若进程被系统回收，下一次打开应用会检查临时目录，仅清理名称和类型符合本应用导出规则的文件。仍应在系统「文件」App 中检查实际保存结果。

构建后在仓库根目录执行 `node qa/native/verify-export.mjs trial-XXXXXX`，末尾替换为本次构建目录名。测试使用 Playwright 的 Chromium 和 WebKit 打开打包后的应用，新建临时档案并导出。它模拟系统分享面板切到后台和返回，检查取消后能否重试、重试密文是否一致、口令能否清空，以及成功后重试按钮是否消失。实体 iPhone 仍需核验分享目标是否实际保存了文件。

1. 安卓在飞行模式下建两个测试档案。用其中一个档案听普通和慢速发音，答完后听例句，再回到首页。另一个档案不应出现前一个孩子的答案、积分或照片。
2. 从「我的伙伴」进小屋，移动家具并保存，在「生活」拍照存入私人相册。返回学习后强制关闭，重新打开核对布局、相册和学习记录。
3. 用同签名包覆盖更新，再次检查档案、照片、积分和背词计划。网络版另测邀请、家庭同步和跨设备登录。
4. 运行 `npm audit --prefix tools/device-trial --omit=dev`，检查构建日志。真机音量、低端设备帧率、系统切换与苹果签名需要在对应设备上确认。
