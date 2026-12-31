# Defilade AAR · 战后复盘

[下载战报工具](https://github.com/AsterleedsGuild0/Defilade-AAR/releases) · [安装与排错](INSTALL.md) · [自动构建](https://github.com/AsterleedsGuild0/Defilade-AAR/actions/workflows/release.yml)

用游戏保存的战报回看一场战斗，或用可选的 Battle Reports 插件记录联机战绩。复盘和导出都在浏览器本地完成，不用上传对局文件。这个非官方项目独立于 [Dynamic Teams](https://github.com/AsterleedsGuild0/DefiladeMutiPlayer)，不改变房间人数和对战规则。

## 已经打完一局？

1. 在游戏结算页点「保存战报」，保留桌面上的 ZIP，**不用解压**。
2. 从 [Releases](https://github.com/AsterleedsGuild0/Defilade-AAR/releases) 的 **Assets** 下载 `BattleReports.html`，用新版 Edge 或 Chrome 打开。只看原版回放不需要安装 Mod。
3. 点「新建复盘」选游戏保存的 ZIP。若有多场，按开局时间切换。点「保存单场战报」，把导出的 HTML 发给队友，队友也可以离线打开。

## 还能看什么？

| 想知道 | 需要的记录 |
| --- | --- |
| 哪支部队走了哪条路，战线何时转移？ | 原版战报 ZIP 或 `rec_*.jsonl` 回放。只有快照时，不推断玩家归属。 |
| AI 下令进攻时，看见了多少敌军？ | 含 AI 快照的房主回放。选择「房主进程」，对照将领日记与同一时刻的实况。 |
| 谁的火箭筒手击毁了哪辆车？ | 插件记录的房主战绩或成员收到的同步战绩。昵称靠本机名册匹配，证据不足时保留未知。 |
| 谁起身后又击倒了原来的对手？ | 导入房主战绩或成员收到的同步战绩，点「故事」。在「战场小人物」切换栏目，展开关键记录，或点编号追踪。可复制单篇发给队友。 |
| 哪辆车重伤后还在活动？ | 有载具血量和连续轨迹的原版回放。在沙盘找「死神擦肩而过」，点选片段回看。 |
| 乘员弃车后去了哪里？ | 房主本机同局的 `worker` 和 `window` 记录。在「一个小兵的一生」里按军籍查找；车毁不等于乘员阵亡。 |
| 谁在伤员恢复前给他治疗？谁在搜取装备后转了岗？ | v0.3.0 起，「战地见闻」列出能关联到具体单位的动作。装备和乘员变化需本机原始记录。 |
| 直升机损失前发生了什么？ | 「载具黑匣子」列出末段位移、高度、掉血和命中线索。房主和成员都使用新版时，成员也能收到摘要。 |

已有采集记录时，点「追加同局」加入对应的原版战报，就能在「战绩与军籍」和「沙盘与将领」间切换。轨迹关联是辅助证据，不是击杀判定。分享前检查玩家昵称，**不要公开原始日志**。

## 想从下一局开始采集？

下载 `BattleReports-v版本号.zip`，按[安装指南](INSTALL.md)把插件放进 **Windows Steam 版**游戏已有的 DFL API 2 环境。插件包不含加载器或游戏文件。无需为了战报安装 Dynamic Teams。

房主可以只做本机采集，也可以把战果同步给同样启用插件的成员。**Steam 多机同步和新版游戏的兼容性尚待实测**。遇到缺失结算，请房主从本机记录导出；不要把部分事件当成完整战绩。

## 从源码运行

需要 Node.js 22 和 PowerShell 7，无需安装 npm 依赖。在仓库根目录运行：

```powershell
node --test
./tests/package.ps1
./package.ps1
```

生成器、插件 ZIP 和 `SHA256SUMS.txt` 写入 `archive/`。命令行也能直接转换游戏战报，例如 `node reports.mjs "C:\Reports\match.zip"`，每场输出一份 HTML 到 `archive/attributed/`。

提交前请用合成数据复现问题，不要附真实战报、账号或聊天内容。发布步骤和检查范围见[维护说明](RELEASING.md)。

## 许可

战报插件和离线生成器采用 [MIT 许可](LICENSE)。
