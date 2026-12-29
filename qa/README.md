# 首轮主题课包、试用和复查

## 课后选练复核

在仓库根目录执行 `npm --prefix backend-English run build`，再执行 `npm run review:recall -- <本地空目录>`。打开生成的「逐词优化与试做.html」，可以按词书、题型、练习重点和词条搜索。程序只读取当前教材的公开投影，不查询学生数据库。相同拼写只计一次，相同例句也只计一次。跳过的题面另存一张表，其他主题示例不计入这份统计。

拼写练习只对照书写形式。例句练习按原文核对顺序，相同片段可互换。两种活动都只能在普通答题反馈后进入，不参与首次作答、积分或测评。运行 `node --test qa/recall-round.test.mjs qa/spelling-recall.test.mjs qa/phrase-recall.test.mjs` 核验词库和练习状态。构建电脑端与 H5 后，用 `node --test --test-name-pattern="optional recall" qa/mobile/profile-continuity.test.mjs` 检查两端页面。自动检查不代替教师听校或学生试用。

## 试用步骤

1. 用隔离环境冻结本轮前的学习流程作为对照。实验组分别使用升级后的练习和升级练习加小屋任务。各组使用同一套目标词、新句子、相近的有效学习时间和相同计分规则。保留本地版本号与课包版本。
2. 经监护人同意后登记学段和匿名编号。先筛出已经会的词。低年级可用口述和字母块，后台保留作答形式，比较时按学段及作答方式分层。
3. 在第一次学习后第 7 天和第 30 天安排独立检查。主指标只用首答。记录最近接触、漏测和是否借助提示。另选没在第 7 天出现的词作为第 30 天主要样本，减少前一次测试带来的练习效应。
4. 另用不同的教室或阳台场景测能否迁移。样板目标是第 7 天无提示首答正确率提升 10 个百分点，至少 90% 的孩子能自己开始第一组，至少 80% 能独立完成首个小屋任务。先用小样本排查操作障碍，随后据观察数据估算正式比较所需人数。
5. 汇报各组的参与、漏测、有效学习时间和成绩。样本充足时由工具计算以孩子为单位的差异区间。正式结论需要复核题目难度、各组使用时长及失访差异。

匿名名单格式是 `[{"id":"P-0001","age":"1-2"}]`。其他学段为 `3-6` 和 `7-9`。成绩文件每个孩子最多一条，格式示例 `[{"id":"P-0001","activeMinutes":5,"d7":{"correct":3,"total":5},"d30":null,"transfer":{"correct":2,"total":3}}]`。空测验填写 `null` 或省略，工具会计入漏测。

```sh
node qa/pilot.mjs assign roster.json > assignment.json
node qa/pilot.mjs report assignment.json results.json > outcomes.json
```

## 发布检查

- GitHub Actions 构建电脑、H5、小程序、运营后台，并验证旧 SQLite 的迁移。跨端任务使用独立 MySQL。生产发布核对原版备份、恢复和灰度回滚。
- `node qa/check-mini-package.mjs` 核对微信小程序主包、分包和总大小。手机常用插画保持原构图和 PNG 格式，按显示尺寸压缩。
- 浏览器集成测试由 `node qa/check-browser-journeys.mjs` 启动隔离服务。电脑或手机构建时使用 `VITE_API_BASE=http://127.0.0.1:3023/api`、`VITE_ROOM_URL=http://127.0.0.1:8957/` 和 `VITE_ROOM_API_BASE=http://127.0.0.1:8957`。参考项目工作流配置测试 MySQL。
- `node qa/report-review-rounds.mjs <测试输出目录>` 从 Jest、TAP 和浏览器实测记录核对 50 个独立场景。任何缺失、跳过或失败都不会算作通过。
- 真机发布前量 Android 和 iOS 各档设备的冷启动、4G 下首次入屋可操作时间、后台恢复、横竖转屏和持续运行。仓鼠屋首屏可操作时间目标 P75 不高于 4 秒。网页的性能实时指标按桌面和移动设备分别采集。签名、重复支付和订单异常仍须配合正式商户环境验收。
- 教材版权和教师人工审校记录是正式教材上线的前置资料。当前两套自编主题标为试用。真实学习效果由家长同意的试用与对照数据给出。

## 两套原创样板素材

电脑和手机课包分别位于 `frontend-English/public/course-packs` 和 `uniapp-English/src/static/course-packs`。两份素材保持一致。小屋指令在两套小屋源目录中的 `assets/course-audio`。运行 `node qa/check-course-assets.mjs` 检查双端的二进制资源和词条编号。

课包单词、例句和小屋指令是项目自编文本。发音是使用 Piper 的 `en_US-ljspeech-medium` 本地合成的美式音频，学习包包含单词音频和完整例句音频。样板尚待独立教师检查音素、语速和题义。 [Piper 音源说明](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/COMMERCIAL_USE.md)

三张课包图使用内置 ImageGen 生成后编码为 WebP，保存至两端课包中的 `garden-v1/cover.webp`、`garden-v1/pictures.webp` 和 `science-v1/cover.webp`。提示词如下。

- 花园封面。Use case: illustration-story. Asset: original wide banner for a Chinese second-grade English vocabulary lesson called Little Garden. Warm gouache and paper-cut texture, mint green with sunny peach, foreground strawberry plant in a terracotta pot, green watering can, two ripe strawberries in a cream bowl, a very small one pet hamster beside the pot. A few broad leaves give depth, warm window light, pleasantly simple silhouettes readable at thumbnail size, design fits existing soft cream and sage learning screens. Composition with all subjects centered in the middle 70% height for crop, panoramic 3:2. No text, letters, numerals, logos or borders.
- 花园听音选图图集。Use case: scientific-educational. Asset: square single educational sprite sheet with a STRICT 2 by 2 equal grid, no separators, same plain pale cream background, one isolated easy-to-identify subject centered in each quadrant, each fits with very generous margins. Top LEFT: a young seedling with two green leaves being planted by one hand into a little pot of soil. Top RIGHT: a sage green watering can pouring water onto a green potted plant. Bottom LEFT: one large bright red strawberry with green calyx. Bottom RIGHT: one tan seed with a thin root beginning to sprout. Warm gouache visuals, strong silhouettes, age 7. Quadrants' subject centers at 25% and 75% x and y exactly, no overlap. No text, labels, borders or shadows that extend into another quadrant.
- 科学小组封面。Use case: illustration-story. Asset: original wide banner for the first lesson of a Chinese grade seven English science vocabulary course. Polished editorial textbook illustration, desk at classroom window, two different-height seedlings, straight ruler, open observation notebook with purely graphical lines, handheld magnifying glass catching warm light. Mint, blue-gray, cream, realistic material details and clean composition; mature and calm, subtle paper texture. All subjects centered in middle 70% height for crop, panoramic 3:2. No text, letters, numerals, logos, people or borders.
