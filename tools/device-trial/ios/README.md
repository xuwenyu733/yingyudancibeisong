# 单词闯关 · 本机体验
这个工程包含学习、录音和伙伴小屋的内置资源。档案、照片和积分独立保存在设备中，测试时请用昵称。首次安装时没有家庭档案。不会连入线上账号、好友服务或正式数据库。

## 用 Xcode 调试
1. 在 Mac 上解压，并打开 WordQuest.xcodeproj，保持同级 Web 文件夹原样。
2. 在 Signing & Capabilities 选自己的开发团队。个人调试可按苹果当前要求使用 Personal Team，必要时换用自己的唯一 Bundle Identifier。
3. 连接自己的 iPhone，选择真机目标并运行。最低部署目标为 iOS 16.4，建议使用新的系统版本。
4. 用「开始本机体验」建立档案，完成第一组后从「我的伙伴」进入学习小屋。测试听音、拍照、横竖屏切换、冷启动恢复和飞行模式。删除 App 会移除本机数据。

当前已在 Windows 构建并检查资源和工程结构。签名、真机音频、相册导出和图形性能仍需实机验证。
[Apple 开发者账号说明](https://developer.apple.com/help/account/basics/about-your-developer-account)
