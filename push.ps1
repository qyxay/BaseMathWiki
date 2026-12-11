<#
.SYNOPSIS
  BaseMathWiki 一键推送：不依赖 github.com:443，改走 api.github.com。
.DESCRIPTION
  用法和 git push 一样：先把改动 commit，再运行本脚本。
  脚本会原样保留你的提交历史（作者、时间、提交信息、SHA 完全一致），
  只做快进推送，绝不强推、不改写远端历史。
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\push.ps1
#>
[CmdletBinding()]
param(
  [string]$Remote = 'origin',
  [string]$Branch = 'main'
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Set-Location -LiteralPath $PSScriptRoot

function Fail([string]$m) { Write-Host "`n[推送已停止] $m" -ForegroundColor Red; exit 1 }
function Info([string]$m) { Write-Host $m -ForegroundColor Cyan }

# ---------- 1. 仓库与凭据 ----------
$url = git config --get "remote.$Remote.url"
if (-not $url) { Fail "找不到远程仓库 $Remote" }
$repo = ($url -replace '^.*github\.com[:/]', '') -replace '\.git$', ''
if ($repo -notmatch '^[^/]+/[^/]+$') { Fail "只支持 github.com 仓库，当前是：$url" }

$credIn = Join-Path $env:TEMP 'bmwiki_cred.txt'
[IO.File]::WriteAllText($credIn, "protocol=https`nhost=github.com`n`n")
$cred = cmd /c "git credential fill < `"$credIn`""
Remove-Item -LiteralPath $credIn -Force -ErrorAction SilentlyContinue
$token = (($cred | Select-String '^password=').Line) -replace '^password=', ''
if (-not $token) { Fail '读不到 GitHub 凭据，请先在 VS Code 里正常登录一次 GitHub' }

$H = @{ Authorization = "token $token"; 'User-Agent' = 'BaseMathWiki-push'; Accept = 'application/vnd.github+json' }
function Api([string]$Method, [string]$Path, $Body) {
  $uri = "https://api.github.com/repos/$repo$Path"
  if ($null -eq $Body) {
    return Invoke-RestMethod -Method $Method -Uri $uri -Headers $H -TimeoutSec 45
  }
  $json = $Body | ConvertTo-Json -Depth 12 -Compress
  return Invoke-RestMethod -Method $Method -Uri $uri -Headers $H `
    -Body ([Text.Encoding]::UTF8.GetBytes($json)) `
    -ContentType 'application/json; charset=utf-8' -TimeoutSec 45
}

# 读取 git 对象的原始字节，避免中文/换行被 PowerShell 转码
function Read-GitObject([string]$Spec) {
  $tmp = Join-Path $env:TEMP ('bmwiki_' + [Guid]::NewGuid().ToString('N') + '.bin')
  cmd /c "git cat-file $(($Spec -split ' ')[0]) $(($Spec -split ' ',2)[1]) > `"$tmp`"" | Out-Null
  $bytes = [IO.File]::ReadAllBytes($tmp)
  Remove-Item -LiteralPath $tmp -Force
  return $bytes
}

# ---------- 2. 比对本地与远端 ----------
$localSha = (git rev-parse HEAD).Trim()
try { $remoteSha = (Api GET "/git/refs/heads/$Branch").object.sha }
catch { Fail "取不到远端 $Branch 分支：$($_.Exception.Message)" }

Info "远端 $Branch : $remoteSha"
Info "本地 HEAD  : $localSha"

if ($remoteSha -eq $localSha) {
  git update-ref "refs/remotes/$Remote/$Branch" $remoteSha
  Write-Host "`n已经是最新的，无需推送。" -ForegroundColor Green
  exit 0
}

git cat-file -e "$remoteSha^{commit}" 2>$null
if ($LASTEXITCODE -ne 0) { Fail '远端有本地没有的提交。先告诉我，我帮你合并，不要强推。' }

git merge-base --is-ancestor $remoteSha HEAD 2>$null
if ($LASTEXITCODE -ne 0) { Fail '本地与远端历史已分叉。先告诉我，我帮你处理。' }

$commits = @(git rev-list --reverse "$remoteSha..HEAD")
Info "`n待推送 $($commits.Count) 个提交"

# ---------- 3. 逐个提交原样上传 ----------
$baseTree = (Api GET "/git/commits/$remoteSha").tree.sha
$lastSha = $remoteSha

foreach ($c in $commits) {
  $c = $c.Trim()
  $short = $c.Substring(0, 7)
  $parent = (git rev-parse "$c^").Trim()

  $entries = @()
  $changes = @(git -c core.quotepath=false diff --name-status --no-renames $parent $c)
  foreach ($line in $changes) {
    if (-not $line) { continue }
    $tab = $line.IndexOf("`t")
    $status = $line.Substring(0, $tab)
    $path = $line.Substring($tab + 1)
    if ($status -eq 'D') {
      $entries += @{ path = $path; mode = '100644'; type = 'blob'; sha = $null }
      continue
    }
    $blobSha = (git rev-parse "$c`:$path").Trim()
    $mode = ((git ls-tree $c -- $path) -split '\s+')[0]
    $bytes = Read-GitObject "blob $blobSha"
    $blob = Api POST '/git/blobs' @{ content = [Convert]::ToBase64String($bytes); encoding = 'base64' }
    if ($blob.sha -ne $blobSha) { Fail "文件内容校验失败：$path" }
    $entries += @{ path = $path; mode = $mode; type = 'blob'; sha = $blob.sha }
    Write-Host "  $status  $path"
  }

  $tree = Api POST '/git/trees' @{ base_tree = $baseTree; tree = $entries }

  # 原始提交信息，连结尾换行都保持一致
  $raw = [Text.Encoding]::UTF8.GetString((Read-GitObject "commit $c"))
  $message = $raw.Substring($raw.IndexOf("`n`n") + 2)
  $author = @{ name = (git log -1 --format=%an $c); email = (git log -1 --format=%ae $c); date = (git log -1 --format=%aI $c) }
  $committer = @{ name = (git log -1 --format=%cn $c); email = (git log -1 --format=%ce $c); date = (git log -1 --format=%cI $c) }

  $new = Api POST '/git/commits' @{
    message   = $message
    tree      = $tree.sha
    parents   = @($lastSha)
    author    = $author
    committer = $committer
  }
  if ($new.sha -ne $c) { Fail "提交 $short 上传后与本地不一致，已停止，远端未改动。" }

  Info "  [OK] $short 已上传"
  $baseTree = $tree.sha
  $lastSha = $new.sha
}

# ---------- 4. 移动分支指针（只快进） ----------
try {
  $r = Api PATCH "/git/refs/heads/$Branch" @{ sha = $lastSha; force = $false }
} catch { Fail "提交已上传，但分支指针更新失败（可能远端刚有新提交）：$($_.Exception.Message)" }

git update-ref "refs/remotes/$Remote/$Branch" $r.object.sha
Write-Host "`n推送完成：$Branch -> $($r.object.sha.Substring(0,7))" -ForegroundColor Green
Write-Host 'GitHub Actions 会自动部署，约 1 分钟后线上更新。' -ForegroundColor Green
