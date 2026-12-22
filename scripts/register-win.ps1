param(
  [Parameter(Mandatory = $true)]
  [string]$ExtensionId,

  [string]$HostName = "com.seuprojeto.downloader"
)

$ErrorActionPreference = "Stop"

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

$manifest = [ordered]@{
  name = $HostName
  description = "Host local para downloads de video via yt-dlp"
  path = $launcherPath
  type = "stdio"
  allowed_origins = @("chrome-extension://$ExtensionId/")
}

New-Item -ItemType Directory -Force -Path $nativeHostsDir | Out-Null
[System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($manifestPath)) | Out-Null

$json = $manifest | ConvertTo-Json -Depth 4
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($manifestPath, $json, $utf8NoBom)

$registryPath = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName"
New-Item -Force -Path $registryPath | Out-Null
Set-ItemProperty -Force -Path $registryPath -Name "" -Value $manifestPath

Write-Output $manifestPath
