# 单词闯关家庭联调

同一台电脑提供家庭登录、学习数据库和受保护的小屋。联机 APK、iOS 工程及手机网页共用同一份移动网页。原[离线试用版](../device-trial/README.md)可单独保留。仅用于可信局域网和测试账号。不要把开发端口转发到公网，也不要把家庭 CA 安装到系统中。

## 开始体验

启动电脑预览和家庭连接页。手机连接同一 Wi-Fi，在安卓联机版填写电脑的局域网 IPv4 地址，或在 iPhone 扫码打开对应的手机网页。如浏览器无法验证证书，需在可信电脑与设备核对地址和证书指纹，无法核实时停止。一次性配对码只显示在电脑本机，十分钟有效。配对后仍须用同一家庭账号登录，选择同一个孩子。

连接页可点「复制手机地址」或「只复制 IP」。前者包括 HTTPS 和端口，不包含配对码。使用非默认端口时，优先粘贴完整地址。新地址必须返回家庭配对表单或带联机标识的应用页才会被记住。地址仍须通过应用内的家庭证书验证。

在题目页看到「已同步」后再到另一台设备的首页点「同步进度」。不用两边同时提交同一组题。若有版本冲突，页面会暂停，选用新进度前会保留原回答。离线时先在原设备恢复网络和同步，不要清缓存、换地址或卸载。地址变化会切换浏览器存储来源。撤销设备可阻止该次登录继续访问服务器，不能远程擦除设备已下载的内容。

## 运行前准备

- Node 24、项目内三个服务和前端依赖、OpenSSL。先备份已有 SQLite 和 MySQL 库，保留原登录密钥和小屋身份命名空间。在专用预览配置中部署学习库迁移，给已完成 1.6.4 升级的 pet_room 依次执行 `npm --prefix pet-house/backend run migrate:room-device`、`npm --prefix pet-house/backend run migrate:room-privacy`，同时验证学习服务的 `PRIVACY_ROOM_ORIGIN` 和小屋回调地址。新库按项目的 schema 初始化。不要将测试库指向个人档案。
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

已有受检预览计划的工作站可在配置中增加 previewLauncher 和 previewPlan 两个绝对路径。使用 `node tools/family-lan/desktop.mjs $cfg start` 复用或恢复原服务。stop 只停止已验证的手机通道。

## 加密备份及还原演练

1. 暂停答题和装修，运行 `node tools/family-lan/desktop.mjs $cfg backup`。两个数据库独立取快照，无跨库事务。只有备份成功且完整性校验通过后才会执行保留策略。
2. 记录命令返回的两个路径。在 `private/backups-v2` 下保存整个 `snapshot-v2-…` 目录，在 `private/backup-keys-v2` 下保存同名的独立随机密钥文件。请分别复制到不同的安全位置，保留目录名。不要打包或分享整个 private 目录。能读取两个路径的本机用户仍可能还原数据，操作系统账户和磁盘也需妥善保护。丢失密钥无法恢复。备份不含设备安装签名、家庭 CA、配对密钥或服务器凭据。
3. 异机使用 Node 24 和本项目的备份工具即可核对副本。下方命令中的 `$archive` 是备份目录路径，`$key` 是配套密钥文件路径，`$newFolder` 必须是已有父目录下**尚不存在**的全新目录。

```powershell
node tools/family-lan/backup.mjs verify $archive $key
node tools/family-lan/backup.mjs restore $archive $key $newFolder
```

工具使用 Node 内置 AES-256-GCM 分别验证清单和两份密文。verify 不写解密文件。restore 核对内容后输出 `learning.db`、`room.sql` 和 `restore.json`，并检查 SQLite 表及外键。还原不会连接生产库、执行 SQL 或覆盖原档案。解密文件含私人信息，必须限制访问。请另用隔离 MySQL 实例测试导入，核对 restore.json 的身份命名空间和表数后再安排业务恢复。旧版启动密钥和签名需从原来的安全位置单独找回。

每次成功备份后，保留最近 30 天的新版副本，且至少保留 3 份有效副本。更老的已验证副本与对应密钥会配对清理。旧明文 `snapshot-…`、异常文件、损坏或缺钥的副本不自动清理。原有明文备份仍需单独保护。制作过程中有短暂的私有明文暂存，正常结束和异常退出路径会清理；断电或强制结束后请在停止备份进程并确认归属后检查 `private/.capture-…` 残留。单独运行 `node --test tools/family-lan/sealed-backup.test.mjs` 可使用临时合成数据验证还原、拒绝覆盖和过期清理。

## 构建安装版与回归

安卓使用 JDK 17、Android SDK 35 和 Build Tools 35.0.0。设置 ANDROID_HOME、WQ_TRIAL_SIGNING_DIR（原测试签名目录）、WQ_GATEWAY_IP（当前私网地址）、WQ_GATEWAY_PORT（默认 5944）、WQ_PAIRED_STATE（上面的 private）、WQ_PAIRED_OUTPUT（新输出目录）。执行 `python tools/family-lan/android/build.py`。安装版只内置家庭公共证书和连接入口，不内置服务器密码、配对码或教材数据库。请勿删除原离线版。

苹果另设 WQ_APP_ICONS 指向本机构建的 Assets.xcassets。执行 `python tools/family-lan/ios/build.py` 获得 Xcode 工程，然后参照 [iOS 说明](ios/README.md) 编译签名。WebKit 自动化不能替代 iPhone 上的真机签名验收。

运行 `node --test tools/family-lan/family-lan.test.mjs` 测试配对、证书、路由和停止权限。浏览器联测使用全新构建的普通 PC/H5（不设置 VITE_PAIRED_LAN），指向独立的 QA_LEARNING_PORT 和 QA_ROOM_PORT。另留出学习端口加一作为临时后端。设置 QA_FAMILY_ONLY=1 后执行 `node qa/check-browser-journeys.mjs`，加 QA_JOURNEY_ENGINE=webkit 再运行一次。脚本使用独立数据库，覆盖跨端续答、冲突、连续两次失败后恢复、回执、旧档导入和退出另一台设备。


### 只读备份盘点与还原对照

电脑家庭入口启动时会检查备份清单时间、过期和异常数量。此快速检查只核对清单。需要验证所有文件内容时，在受限的运维目录运行以下命令，`$state` 指配置中的私有数据目录。盘点不清理文件。没有有效备份时先检查密钥和旧目录，尤其不要删掉仅剩的可恢复副本。

```powershell
node tools/family-lan/backup.mjs inventory $state
node tools/family-lan/backup.mjs restore $archive $key $newFolder $referenceLearningDb
node tools/family-lan/backup.mjs compare $newFolder $referenceLearningDb
```

`$referenceLearningDb` 是同一环境较新、已核验的隔离学习库副本。带此参数还原时，`restore.json` 会记录旧家庭或孩子已移除、登录撤销和同意状态变化等差异数量，不写名单或回答。没有可用的较新库时还原仍会标明等待核对。单独的 compare 可在获得新参考副本后再执行。旧版缺少列时，先在隔离库完成迁移。备份工具不直接执行生产回切。

即使学习库差异为零，还要单独核对小屋、好友关系、分享、聊天、删除申请和备份之后的撤回。复核完成前保持还原副本隔离，不将旧登录或旧权限直接带回运行环境。
