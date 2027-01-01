# 维护与发布

[Build and release](https://github.com/AsterleedsGuild0/Defilade-AAR/actions/workflows/release.yml) 在面向 `main` 的 PR、`main` 推送和手动运行时执行测试与打包。成功后可在该次运行的 **Artifacts → BattleReports** 下载构建结果。这些操作不会创建 Release。

## 准备版本

推送标签前选定发布类型。**普通版本标签会直接发布为正式版并标记为 Latest**，不会先生成预发布版。

| 插件版本示例 | 标签 | 发布结果 |
| --- | --- | --- |
| `0.3.1-rc.1` | `v0.3.1-rc.1` | Pre-release，不改变 Latest |
| `0.3.1` | `v0.3.1` | 正式版，设为 Latest |

判断预发布时只看 `+` 之前是否有连字符。构建信息中的连字符不影响发布类型。

1. 在 `dfl/plugins/battle_reports/plugin.json` 设置版本号（不带 `v`）。生成器和压缩包从这里读取版本。更新玩家指南，新增与标签同名的说明文件（例如 `releases/v0.3.1-rc.1.md`），写清下载选项、适用版本和未验证项目。
2. 在仓库根目录用 Node.js 22、PowerShell 7 运行 `node --test`、`./tests/package.ps1`、`./package.ps1 -Tag v0.3.1-rc.1`。最后一个命令的标签必须与插件版本一致。默认输出在 `archive/`，也可用 `-OutputDirectory` 指定绝对路径。
3. 打开 `archive/BattleReports.html`，用原版 ZIP 验证选局、预览、保存和离线重开。另用同局的采集文件检查玩家归属。不要把私人日志、对局档案或整个 `archive/` 提交或上传。
4. 在准备发布的 `main` 提交上确认 Actions 通过。CI 还会用独立的 Godot 4.5.1 测试军籍采集与同步协议，不需要安装游戏。`verify.mjs` 和 `tests/roundtrip.gd` 需要本机历史数据，不作为公开 CI 的前提。

## 由 GitHub Actions 发包

确认有权发布、当前提交就是已通过检查的提交且版本号未使用，再推送一个标签。正式版还须先完成下方的 Steam 联机验收。例如：

```powershell
$version = (Get-Content ./dfl/plugins/battle_reports/plugin.json -Raw | ConvertFrom-Json).version
git tag "v$version" HEAD
git push origin "refs/tags/v$version"
```

只有推送 `v` 开头的标签才会触发发布。工作流重新构建，核对标签、版本说明和 SHA-256 后，用 GitHub 自带的令牌创建对应类型的 Release。发布任务只上传该次构建的插件 ZIP、离线 HTML 和 `SHA256SUMS.txt`，不会从维护者电脑取文件。

从 [Releases](https://github.com/AsterleedsGuild0/Defilade-AAR/releases) 下载三件附件到同一空目录。用 `Get-FileHash -Algorithm SHA256 .\BattleReports*` 对照 `SHA256SUMS.txt`，并确认 ZIP 内有 `INSTALL.md`、`BattleReports.html` 和 `dfl/plugins/battle_reports/plugin.json`。

若工作流失败，先检查失败步骤和是否已生成草稿。网络故障且没有同名发布时，可重跑原标签工作流。若需修改已推送的内容，递增版本并发布新标签，不移动旧标签或替换已公开附件。

## 推送正式版标签前

在适配当前游戏的 DFL 上验证 Steam 私人房间：房主和成员均安装时，对照两端结算及战斗事件；有成员不安装时，检查入房、开局和下令；退房再开一局，确认事件不串局。记录游戏构建号、DFL 版本及结果。通过后用正式版本号更新插件和发布说明，重新检查并推送新标签，不直接把候选版改为正式版。
