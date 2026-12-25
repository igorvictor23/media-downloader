param(
  [string]$ExtensionId,

  [string]$HostName = "com.downframe.downloader",

  [switch]$AllowRelocate
)

$ErrorActionPreference = "Stop"
$DefaultExtensionId = "gbjdmjjabmbgcekaokdfokleffpnnedm"

if ([string]::IsNullOrWhiteSpace($ExtensionId)) {
  if (-not [string]::IsNullOrWhiteSpace($env:CHROME_EXTENSION_ID)) {
    $ExtensionId = $env:CHROME_EXTENSION_ID.Trim()
  } else {
    $ExtensionId = $DefaultExtensionId
  }
}

if ($ExtensionId -notmatch '^[a-zA-Z0-9]+$') {
  throw "ID da extensao invalido."
}

if ($HostName -notmatch '^[a-z0-9_.]+$' -or
    $HostName.StartsWith(".") -or
    $HostName.EndsWith(".") -or
    $HostName.Contains("..")) {
  throw "Nome do host invalido."
}

$rootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$binDir = Join-Path $rootDir "host\bin"
$nodePath = Join-Path $binDir "node.exe"
if (-not (Test-Path -LiteralPath $nodePath -PathType Leaf)) {
  $nodeCommand = Get-Command "node.exe" -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($nodeCommand) {
    $nodePath = $nodeCommand.Source
  } else {
    throw "Node.js 22+ nao encontrado. Instale-o pelo gerenciador oficial ou disponibilize node.exe em host\bin\."
  }
}

$nodeVersionOutput = & $nodePath --version 2>$null
if ($LASTEXITCODE -ne 0 -or $nodeVersionOutput -notmatch '^[vV]?(\d+)\.') {
  throw "Nao foi possivel validar a versao de Node.js em $nodePath."
}
$nodeMajorVersion = [int]([regex]::Match($nodeVersionOutput, '^[vV]?(\d+)\.').Groups[1].Value)
if ($nodeMajorVersion -lt 22) {
  throw "O DownFrame requer Node.js 22 ou superior; encontrado: $nodeVersionOutput"
}

$ytDlpPath = Join-Path $binDir "yt-dlp.exe"
if (-not (Test-Path -LiteralPath $ytDlpPath -PathType Leaf)) {
  $ytDlpCommand = Get-Command "yt-dlp.exe" -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($ytDlpCommand) {
    $ytDlpPath = $ytDlpCommand.Source
  } else {
    throw "yt-dlp.exe nao encontrado em host\bin\ nem no PATH. Obtenha a versao oficial em https://github.com/yt-dlp/yt-dlp/releases."
  }
}

$ffmpegPath = Join-Path $binDir "ffmpeg.exe"
if (-not (Test-Path -LiteralPath $ffmpegPath -PathType Leaf)) {
  $ffmpegCommand = Get-Command "ffmpeg.exe" -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($ffmpegCommand) {
    $ffmpegPath = $ffmpegCommand.Source
  } else {
    throw "ffmpeg.exe nao encontrado em host\bin\ nem no PATH. Consulte https://ffmpeg.org/download.html."
  }
}

$launcherPath = [System.IO.Path]::GetFullPath(
  (Join-Path $rootDir "host\launchers\host-win.bat")
)

if (-not (Test-Path -LiteralPath $launcherPath -PathType Leaf)) {
  throw "Launcher nao encontrado: $launcherPath"
}

$nativeHostsDir = Join-Path $env:APPDATA "NativeMessagingHosts"
$manifestPath = [System.IO.Path]::GetFullPath(
  (Join-Path $nativeHostsDir "$HostName.json")
)
$regKey = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName"

if (Test-Path -LiteralPath $manifestPath -PathType Leaf) {
  $existingManifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($existingManifest.name -ne $HostName) {
    throw "O manifesto existente nao corresponde a esta instalacao do DownFrame: $manifestPath"
  }
  if (-not $AllowRelocate -and
      (-not $existingManifest.path -or
      [System.IO.Path]::GetFullPath($existingManifest.path) -ne $launcherPath)) {
    throw "O manifesto existente nao corresponde a esta instalacao do DownFrame: $manifestPath"
  }
}

if (Test-Path -LiteralPath $regKey) {
  $existingRegistration = (Get-Item -Path $regKey).GetValue("")
  if (-not $existingRegistration -or
      [System.IO.Path]::GetFullPath($existingRegistration) -ne $manifestPath) {
    throw "A chave do host ja aponta para outro manifesto; nenhum registro foi alterado."
  }
}

$manifest = [ordered]@{
  name = $HostName
  description = "Host local para downloads de midia via yt-dlp"
  path = $launcherPath
  type = "stdio"
  allowed_origins = @("chrome-extension://$ExtensionId/")
}

New-Item -ItemType Directory -Force -Path $nativeHostsDir | Out-Null
[System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($manifestPath)) | Out-Null

$json = $manifest | ConvertTo-Json -Depth 4
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($manifestPath, $json, $utf8NoBom)

New-Item -Path $regKey -Force | Out-Null
Set-Item -Path $regKey -Value $manifestPath | Out-Null

Write-Output $manifestPath
Write-Host "Host DownFrame registrado."
Write-Host "Node.js: $nodeVersionOutput ($nodePath)"
Write-Host "yt-dlp: $ytDlpPath"
Write-Host "FFmpeg: $ffmpegPath"
