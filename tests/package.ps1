#requires -Version 7.0
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$plugin = 'dfl/plugins/battle_reports'
$version = (Get-Content -LiteralPath "$root/$plugin/plugin.json" -Raw | ConvertFrom-Json).version
$archive = "BattleReports-v$version.zip"
$viewer = 'BattleReports.html'
$tmp = [IO.Directory]::CreateDirectory((Join-Path $PSScriptRoot ([guid]::NewGuid().ToString()))).FullName
try {
    $out = "$tmp/发布 文件"
    foreach ($tag in '', $version, "V$version", "v$version.1") {
        try {
            & "$root/package.ps1" -OutputDirectory $out -Tag $tag
            throw "错误接受了标签：[$tag]"
        } catch [ArgumentException] {
            if ($_.Exception.ParamName -ne 'Tag') { throw }
        }
        if (Test-Path -LiteralPath $out) { throw '错误的标签不应写入输出目录。' }
    }

    & "$root/package.ps1" -OutputDirectory $out -Tag "v$version"
    $names = (Get-ChildItem -LiteralPath $out -Force).Name
    if (Compare-Object @($archive, $viewer, 'SHA256SUMS.txt') $names -CaseSensitive) {
        throw "发布文件不符：$names"
    }
    $sums = foreach ($name in $archive, $viewer) {
        $hash = (Get-FileHash -LiteralPath "$out/$name" -Algorithm SHA256).Hash.ToLowerInvariant()
        "$hash  $name`n"
    }
    $manifest = [IO.File]::ReadAllBytes("$out/SHA256SUMS.txt")
    if ([Text.Encoding]::ASCII.GetString($manifest) -cne ($sums -join '')) { throw 'SHA256SUMS.txt 内容或格式错误。' }

    $expected = @('INSTALL.md', 'LICENSE', $viewer)
    foreach ($file in 'plugin.json','main.gd','capture.gd','battle.gd','flight.gd','equipment.gd','rescue.gd','veterans.gd','wire.gd','events.gd','channel.gd') {
        $expected += "$plugin/$file"
    }
    $zip = [IO.Compression.ZipFile]::OpenRead("$out/$archive")
    try {
        if (Compare-Object $expected $zip.Entries.FullName -CaseSensitive) {
            throw "ZIP 路径不符：$($zip.Entries.FullName)"
        }
        foreach ($entry in $zip.Entries) {
            $name = $entry.FullName
            $path = if ($name -ceq $viewer) { "$out/$viewer" } else { "$root/$name" }
            $stream = $entry.Open()
            try { $hash = (Get-FileHash -InputStream $stream).Hash } finally { $stream.Dispose() }
            if ($hash -ne (Get-FileHash -LiteralPath $path).Hash) { throw "ZIP 内容不符：$name" }
        }
    } finally { $zip.Dispose() }

    # Check the JavaScript as shipped, after embedding and escaping all modules.
    $html = [IO.File]::ReadAllText("$out/$viewer")
    if (!$html.Contains([IO.File]::ReadAllText("$root/LICENSE"))) { throw '离线页面缺少许可。' }
    if ($html -cnotmatch '(?s)<script type="module">(.+?)</script>') { throw '离线页面缺少主脚本。' }
    $Matches[1] | node --input-type=module --check
    if ($LASTEXITCODE) { throw '离线页面脚本无法解析。' }

    # Rebuild without a tag in a nonempty archive, never in the player's actual archive.
    [void][IO.Directory]::CreateDirectory("$tmp/archive")
    $log = "$tmp/archive/private.jsonl"
    [IO.File]::WriteAllText($log, 'PRIVATE')
    & "$root/package.ps1" -OutputDirectory "$tmp/archive"
    if ([IO.File]::ReadAllText($log) -cne 'PRIVATE') { throw '打包不应改动已有记录。' }
    foreach ($name in $archive, $viewer, 'SHA256SUMS.txt') {
        if ((Get-FileHash -LiteralPath "$tmp/archive/$name").Hash -ne (Get-FileHash -LiteralPath "$out/$name").Hash) {
            throw "重复打包内容不一致：$name"
        }
    }
    '通过：发布标签、产物清单、解压路径与内容、离线页面语法、校验和、重复打包与私有记录隔离。'
} finally {
    [IO.Directory]::Delete($tmp, $true)
}
