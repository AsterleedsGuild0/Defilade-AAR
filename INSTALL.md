# Defilade 战报 · 安装与使用

**只看原版战场回放，下载 `BattleReports.html` 就够了。** 不用改游戏，也不用装插件。想记录联机战绩、查看军籍和换乘，再装下方的可选插件。插件只能采集安装后打的对局。

在 [战报发布列表](https://github.com/AsterleedsGuild0/Defilade-AAR/releases) 找到对应版本（可能标为 Pre-release），展开 **Assets**：

- `BattleReports.html`：独立的离线战报生成器。
- `BattleReports-v版本号.zip`：含生成器、本指南和 `dfl/plugins/battle_reports/` 插件，不含 DFL 加载器。已有此包就不用另下 HTML。
- `SHA256SUMS.txt`：用于核对下载文件的 SHA-256。不要把 `Source code` 当成安装包。

## 直接打开原版战报

1. 在游戏里点「保存战报」，到桌面找 ZIP。自动保存的战报在桌面的 `Defilade reports` 文件夹。
2. 用新版 Edge 或 Chrome 打开下载好的 `BattleReports.html`。如果下的是安装包，先解压安装包。
3. 点「新建复盘」，选择**游戏保存的 ZIP**，不用解压。不要选插件安装包 `BattleReports-v版本号.zip`。
4. 如果有多场，在下拉框按开局时间切换。预览后点「保存单场战报」，每次只保存当前一场。原版快照可以看沙盘，不能据此认定哪位玩家取得了战果。

## 可选：安装联机采集插件（Windows Steam 版）

**先确认有适配当前游戏的 DFL API 2。** 已有可用的 DFL 就沿用，不要覆盖已有加载器、DLL 或备份。无需另装 DefiladeSE 或 Dynamic Teams。

还没有 DFL？可查阅 [T Defilade Mods 上游安装说明](https://github.com/Tr-st-n/T-Defilade-Mods#install) 和 [上游发布列表](https://github.com/Tr-st-n/T-Defilade-Mods/releases)。另一个例子是 [Dynamic Teams v1.1.3 的完整 ZIP](https://github.com/AsterleedsGuild0/DefiladeMutiPlayer/releases/tag/v1.1.3)，随附 DFL API 2，标明适用游戏 v0.1.277（Build 27690032）。这些包还带有其他 MOD，各有联机要求。先核对版本，再按所选项目的说明安装，别叠装两套加载器。**游戏更新后的兼容性未实测**；版本不符时不要绕过校验，先用独立 HTML。

1. 完全退出游戏。Steam 库右键 Defilade → 管理 → 浏览本地文件，找到 `Defilade.exe` 所在目录。
2. 解压战报安装包，只把其中 `dfl\plugins\battle_reports` 整个文件夹复制到游戏的 `dfl\plugins\` 下。保留其他插件和配置。最终应能从 `Defilade.exe` 旁边依次打开 `dfl\plugins\battle_reports\plugin.json`，不要多套一层 `dfl`。
3. 从 Steam 启动游戏，查看主菜单的 `Battle Reports` 版本是否与安装包一致。生成器可以放在游戏目录之外。

**只在本机记录**：退出游戏，在插件目录（与 `plugin.json` 同级）新建无扩展名的空文件 `LOCAL_ONLY`，再启动游戏。这样既不发送也不接收战果，仍会在本机记录。移走该文件可恢复同步。注意不要建成 `LOCAL_ONLY.txt`。

## 打完一局，选哪些文件？

将下面这一行粘贴到 Windows 文件资源管理器的地址栏，按回车打开游戏数据目录：

```text
%APPDATA%\Godot\app_userdata\Defilade
```

| 想看什么 | 在「新建复盘」里选什么 |
| --- | --- |
| 房主战绩 | `battle_reports\rounds` 里本局文件名带 `_host_` 的一个 `.jsonl`。 |
| 成员收到的战绩 | 同一目录下带 `_received_` 的一个 `.jsonl`。它已经是房主同步的战果，不要再加房主文件。 |
| 详细军籍、换乘和本机昵称 | 在房主的 `battle_reports\local` 里同时选同局的 `_worker_` 和 `_window_` 两个 `.jsonl`。窗口记录只补名册和开局时间，不要混入 `rounds`。 |
| 本机观测和直升机黑匣子 | 单独选 `battle_reports\local` 中本局的 `_window_`。有房主 `_worker_` 时也可单独查看房主记录。 |

**Steam 多人同步尚未实测。** 按插件设计，房主和需要接收战果的成员都要启用插件和同步，成员会自动订阅。其他成员不必为战报装插件。结算后等几秒再退房。没有收到文件，或提示「未见结算」，请让房主检查本局记录并导出 HTML；不完整的记录只能看已采集事件。

**战绩和沙盘一起看**：选好上表中的一种记录，再点「追加同局」加入原版 ZIP 或同一局的 `rec_*.jsonl`。缺少将领日记时，可从房主的 `play_logs` 追加本局 `rec_*_battle_*.jsonl`，在下拉框选「房主进程」。可附上对应的 `play_*.log` 帮助判定胜负，不能只选 `.log`。换另一局请点「新建复盘」，不要继续追加。

**从 v0.3.0 起，战报新增「战地见闻」和「载具黑匣子」。** 房主和成员都升级后，同步文件中才会保留治疗候选、命中线索、末段飞行摘要和掉血摘要。旧版仍可读基础战绩，不能补录以前没有采到的动作。要看搜取、武器状态、转岗、乘员进出和完整轨迹，用本机 `window` 或房主 `worker` 原始记录。军籍号指人，单位号指本份记录中的战场对象，两者不必相同。治疗进度、搜取动作和炮兵身份分别不能证明救起、获得武器或具体弹道。证据不足时保留未知。

**分享前先检查昵称。** 生成器只在本机处理文件。插件同步的是战果事件，不传昵称；昵称来自各自的本机名册，导出的战报仍可能显示昵称。只分享检查过的单场 HTML，不要公开原始 ZIP、日志或整个数据目录。

## 常见问题

- **ZIP 格式不支持、损坏或超过 256 MiB**：确认选的是游戏导出的原版 ZIP。也可以直接从 `play_logs` 选本局的 `rec_*.jsonl`。
- **没收到房主战果**：单独选 `local` 下同局的 `_window_` 可看本机观察到的阵亡、恢复和载具损失。计时从本机开始记录算起，不判击杀。可加同一窗口的 `rec_*.jsonl` 和 `play_*.log` 看原版沙盘，两个时钟独立。若有 `_received_` 或 `_worker_`，只选其中一个与窗口配对，窗口只补名册和开局时间，不把本机损失叠加到房主战绩。
- **排查载具损失**：单独选本机窗口或房主 `_worker_` 可看掉血、履带状态变化和直升机损失前最多 6 秒的记录。一次掉血可能包含多次命中。轨迹、同次采样和最近命中只是线索，不计入击毁。原版沙盘显示的是快照中的血量和残骸，不把载具消失当击毁。联机只发摘要和候选编号，不传原始坐标与轨迹。
- **多场候选、时间或模式不一致**：重新「新建复盘」，只选一局的采集记录和一份对应的 `rec`。无法确认是否同局时分开看。
- **没有生成记录**：检查插件路径及 `OFF` 开关。在游戏数据目录的 `dfl.log` 或 `dfl_battle.log` 里查找 `api 2`、`battle_reports` 和 `Local recording ready`。若加载器提示游戏版本不支持，请等适配版本；若提示写入失败，检查磁盘空间和数据目录写入权限。

## 更新、停用与卸载

先退出游戏。以下操作只针对游戏目录里的 `dfl\plugins\battle_reports`，**不要删除游戏数据目录里的 `battle_reports` 或 `play_logs`**。

- **更新**：把旧插件文件夹移到 `dfl\plugins` 之外，再按上文复制新版。需要时把原来的 `LOCAL_ONLY` 或 `OFF` 放回新版插件目录。生成器直接换成新版 HTML，保留已导出的单场战报。
- **暂时停用**：在 `plugin.json` 旁放一个无扩展名的空文件 `OFF`；移走后重启游戏即可恢复。
- **卸载**：仅移走战报插件文件夹，保留 DFL、DLL 和其他插件。独立 HTML 仍可打开以前的记录。
