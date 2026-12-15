# 单词闯关家庭联调

同一台电脑提供家庭登录、学习数据库和受保护的小屋。联机 APK、iOS 工程及手机网页共用同一份移动网页。原[离线试用版](../device-trial/README.md)可单独保留。仅用于可信局域网和测试账号。不要把开发端口转发到公网，也不要把家庭 CA 安装到系统中。

## 开始体验

启动电脑预览和家庭连接页。手机连接同一 Wi-Fi，在安卓联机版填写电脑的局域网 IPv4 地址，或在 iPhone 扫码打开对应的手机网页。如浏览器无法验证证书，需在可信电脑与设备核对地址和证书指纹，无法核实时停止。一次性配对码只显示在电脑本机，十分钟有效。配对后仍须用同一家庭账号登录，选择同一个孩子。

在题目页看到「已同步」后再到另一台设备的首页点「同步进度」。不用两边同时提交同一组题。若有版本冲突，页面会暂停，选用新进度前会保留原回答。离线时先在原设备恢复网络和同步，不要清缓存、换地址或卸载。地址变化会切换浏览器存储来源。撤销设备可阻止该次登录继续访问服务器，不能远程擦除设备已下载的内容。

## 运行前准备

- Node 24、项目内三个服务和前端依赖、OpenSSL。先备份已有 SQLite 和 MySQL 库，保留原登录密钥和小屋身份命名空间。在专用预览配置中部署学习库迁移，给已完成 1.6.4 升级的 pet_room 执行 `npm --prefix pet-house/backend run migrate:room-device`。新库按项目的 schema 初始化。不要将测试库指向个人档案。
- 先启动只监听回环的学习服务和登录保护的小屋、PC 和普通 H5 预览。手机服务不需要直连 MySQL。使用单独的构建目录，下面的手机构建会覆盖当前工作副本的 H5 产物。
- 连接配置、签名目录、密钥、照片和数据库备份应在代码与所有 Web 根目录之外。以下示例在 Windows PowerShell 中运行，路径与网卡名按本机填写。配置文件为 UTF-8 无 BOM。

```powershell
$env:VITE_PAIRED_LAN='1'
$env:VITE_API_BASE=''
$env:VITE_ROOM_URL=''
$env:VITE_ROOM_API_BASE=''
$env:WQ_LOCAL_VOICE_PORT=''
npm.cmd --prefix uniapp-English run build:h5
if ($LASTEXITCODE) { throw 'Mobile build failed' }
$base=Join-Path $env:LOCALAPPDATA 'WordQuest\FamilyLAN'
$directory=Join-Path $base ('mobile-'+[guid]::NewGuid())
node tools/family-lan/stage.mjs uniapp-English/dist/build/h5 $directory
if ($LASTEXITCODE) { throw 'Mobile staging failed' }
$private=Join-Path $base 'private'
[void][IO.Directory]::CreateDirectory($private)
$cfg=Join-Path $base 'connection.json'
$config=@{
  directory=$directory
  state=$private
  network='WLAN'
  openssl=(Get-Command openssl.exe).Source
  ports=@{ desktop=5213; phone=5214; pair=5943; gateway=5944; learning=3062; room=8987 }
  signature=(Get-FileHash -LiteralPath (Join-Path $directory 'manifest.local.json') -Algorithm SHA256).Hash.ToLowerInvariant()
}
if (Test-Path -LiteralPath $cfg) { throw 'Preserve the existing configuration first' }
[IO.File]::WriteAllText($cfg,($config|ConvertTo-Json -Depth 4),[Text.UTF8Encoding]::new($false))
node tools/family-lan/start.mjs $cfg
```

同一台电脑保留同一个 private 目录。停止家庭通道用 `node tools/family-lan/stop.mjs $cfg`。首次在本机生成独立 CA 和配对密钥。更换 Wi-Fi 后按新地址重启。手机端只可访问已配对的业务路由，浏览器配对有效期七天，家庭设备登录最长三十天。测试结束可关闭手机通道，局域网与防火墙策略由网络所有者管理。

已有受检预览计划的工作站可在配置中增加 previewLauncher 和 previewPlan 两个绝对路径。使用 `node tools/family-lan/desktop.mjs $cfg start` 复用或恢复原服务。stop 只停止已验证的手机通道。backup 只供原预览计划使用，在 private 下生成 SQLite 在线备份和本机 MySQL 导出。两个库独立取快照，备份时请暂停答题和装修。备份不含签名、家庭 CA 或启动密钥，务必单独保管这些原始材料。

## 构建安装版与回归

安卓使用 JDK 17、Android SDK 35 和 Build Tools 35.0.0。设置 ANDROID_HOME、WQ_TRIAL_SIGNING_DIR（原测试签名目录）、WQ_GATEWAY_IP（当前私网地址）、WQ_GATEWAY_PORT（默认 5944）、WQ_PAIRED_STATE（上面的 private）、WQ_PAIRED_OUTPUT（新输出目录）。执行 `python tools/family-lan/android/build.py`。安装版只内置家庭公共证书和连接入口，不内置服务器密码、配对码或教材数据库。请勿删除原离线版。

苹果另设 WQ_APP_ICONS 指向本机构建的 Assets.xcassets。执行 `python tools/family-lan/ios/build.py` 获得 Xcode 工程，然后参照 [iOS 说明](ios/README.md) 编译签名。WebKit 自动化不能替代 iPhone 上的真机签名验收。

运行 `node --test tools/family-lan/family-lan.test.mjs` 测试配对、证书、路由和停止权限。浏览器联测使用全新构建的普通 PC/H5（不设置 VITE_PAIRED_LAN），指向独立的 QA_LEARNING_PORT 和 QA_ROOM_PORT。另留出学习端口加一作为临时后端。设置 QA_FAMILY_ONLY=1 后执行 `node qa/check-browser-journeys.mjs`，加 QA_JOURNEY_ENGINE=webkit 再运行一次。脚本使用独立数据库，覆盖跨端续答、冲突、连续两次失败后恢复、回执、旧档导入和退出另一台设备。
