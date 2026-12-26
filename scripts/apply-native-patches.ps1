# apply-native-patches.ps1 -- 重新应用项目对 node_modules 的本地补丁
#
# 为什么需要：npm install / 重新 prebuild 会把 node_modules 还原，下面这些补丁会丢失，
# 直接表现就是「1080P/480P 等 DASH 档位播放失败（403）」。build-apk.ps1 会在每次构建前
# 自动调用本脚本，所以正常情况下不用手动跑。
#
# 用法：powershell -ExecutionPolicy Bypass -File scripts\apply-native-patches.ps1 [-ProjectRoot <路径>]
#
# 做三件事：
#   1) 移除 expo-video 的 android.publication 字段 —— SDK 58 默认用预编译 aar，
#      不删这个字段，我们对 expo-video 原生代码的任何修改都不会被编译进 APK
#   2) 给 expo-video 的 DataSourceUtils.kt 打补丁 —— 让本地 .mpd 里的 http 分片
#      走带 headers 的 OkHttp（B 站 CDN 缺 Referer 会 403）
#   3) 把 modules/bili-cookie 物化到 node_modules —— expo autolinking 只扫 node_modules

param([string]$ProjectRoot = '')

$ErrorActionPreference = 'Stop'
if (-not $ProjectRoot) { $ProjectRoot = Split-Path $PSScriptRoot -Parent }
if (-not (Test-Path $ProjectRoot)) { throw "project root not found: $ProjectRoot" }

$env:Path = 'C:\Users\shmvc\AppData\Local\node-portable\node-v26.13.0-win-x64;' + $env:Path

$videoDir = Join-Path $ProjectRoot 'node_modules\expo-video'
if (-not (Test-Path $videoDir)) {
    Write-Host "skip: expo-video not installed in $ProjectRoot" -ForegroundColor DarkYellow
    exit 0
}

# ---------- 1) 强制 expo-video 从源码编译 ----------
$cfg = Join-Path $videoDir 'expo-module.config.json'
if (Test-Path $cfg) {
    $js = @"
const fs = require('fs');
const p = process.argv[2];
const j = JSON.parse(fs.readFileSync(p, 'utf8'));
if (j.android && j.android.publication) {
  delete j.android.publication;
  fs.writeFileSync(p, JSON.stringify(j, null, 2) + '\n');
  console.log('REMOVED_PUBLICATION');
} else {
  console.log('ALREADY_CLEAN');
}
"@
    $tmpJs = Join-Path $env:TEMP 'bili-cfg-patch.js'
    [System.IO.File]::WriteAllText($tmpJs, $js, (New-Object System.Text.UTF8Encoding($false)))
    $out = & node $tmpJs $cfg
    if ($LASTEXITCODE -ne 0) { throw "failed to patch $cfg (node exit $LASTEXITCODE)" }
    if ($out -eq 'REMOVED_PUBLICATION') {
        Write-Host "  [1/3] expo-video: 已移除 publication（改为源码编译）" -ForegroundColor Green
    } else {
        Write-Host "  [1/3] expo-video: publication 已经是移除状态" -ForegroundColor DarkGray
    }
}

# ---------- 2) DataSourceUtils.kt 补丁 ----------
$kt = Join-Path $videoDir 'android\src\main\java\expo\modules\video\utils\DataSourceUtils.kt'
if (Test-Path $kt) {
    $text = [System.IO.File]::ReadAllText($kt)
    # npm 包里的源码是 LF 换行，而 PowerShell here-string 是 CRLF，统一后再比较/替换
    $usesCrlf = $text.Contains("`r`n")
    $norm = $text.Replace("`r`n", "`n")
    if ($norm.Contains('[patched]')) {
        Write-Host "  [2/3] DataSourceUtils.kt: 补丁已存在" -ForegroundColor DarkGray
    } else {
        $oldLf = (@'
  } else {
    DefaultDataSource.Factory(context)
  }
'@).Replace("`r`n", "`n")
        $newLf = (@'
  } else {
    // [patched] 顶层源是本地文件（如自建 DASH 的 .mpd）时，ExoPlayer 仍要去请求 MPD 里
    // BaseURL 指向的 http 分片。默认 DefaultDataSource.Factory(context) 会丢弃
    // VideoSource.headers，导致 B 站 CDN 因缺少 Referer 返回 403，DASH 无法播放。
    // 这里把带 headers 的 OkHttp 工厂作为 DefaultDataSource 的 http 基座：
    // file:// 仍走本地文件，https 分片走 OkHttp + headers。
    DefaultDataSource.Factory(
      context,
      buildOkHttpDataSourceFactory(context, videoSource, cacheStorageKey)
    )
  }
'@).Replace("`r`n", "`n")
        if (-not $norm.Contains($oldLf)) {
            throw "DataSourceUtils.kt 结构与预期不符，无法自动打补丁（expo-video 可能升级了），请手动检查：$kt"
        }
        $result = $norm.Replace($oldLf, $newLf)
        if ($usesCrlf) { $result = $result.Replace("`n", "`r`n") }
        [System.IO.File]::WriteAllText($kt, $result, (New-Object System.Text.UTF8Encoding($false)))
        Write-Host "  [2/3] DataSourceUtils.kt: 已打补丁（DASH 分片带 Referer）" -ForegroundColor Green
    }
}

# ---------- 3) 物化 bili-cookie 本地模块 ----------
$modSrc = Join-Path $ProjectRoot 'modules\bili-cookie'
$modDst = Join-Path $ProjectRoot 'node_modules\bili-cookie'
if (Test-Path $modSrc) {
    robocopy $modSrc $modDst /MIR /NFL /NDL /NJH /NJS | Out-Null
    Write-Host "  [3/3] bili-cookie: 已物化到 node_modules" -ForegroundColor Green
} else {
    Write-Host "  [3/3] bili-cookie: 项目没有该模块，跳过" -ForegroundColor DarkGray
}

Write-Host "native patches applied: $ProjectRoot" -ForegroundColor Cyan