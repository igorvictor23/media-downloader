param(
  [string]$HostName = "com.downframe.downloader"
)

$ErrorActionPreference = "Stop"

if ($HostName -notmatch '^[a-z0-9_.]+$' -or
    $HostName.StartsWith(".") -or
    $HostName.EndsWith(".") -or
    $HostName.Contains("..")) {
  throw "Nome do host invalido."
}

$nativeHostsDir = Join-Path $env:APPDATA "NativeMessagingHosts"
$manifestPath = [System.IO.Path]::GetFullPath(
  (Join-Path $nativeHostsDir "$HostName.json")
)
$regKey = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName"

if (-not (Test-Path -LiteralPath $regKey)) {
  Write-Output "O host $HostName ja esta desregistrado."
  exit 0
}

$registeredManifest = (Get-Item -Path $regKey).GetValue("")
if (-not $registeredManifest -or
    [System.IO.Path]::GetFullPath($registeredManifest) -ne $manifestPath) {
  throw "A chave do host aponta para outro manifesto; nenhum registro foi removido."
}

if (Test-Path -LiteralPath $manifestPath -PathType Leaf) {
  $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $rootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
  $expectedLauncher = [System.IO.Path]::GetFullPath(
    (Join-Path $rootDir "host\launchers\host-win.bat")
  )

  if ($manifest.name -ne $HostName -or
      [System.IO.Path]::GetFullPath($manifest.path) -ne $expectedLauncher) {
    throw "O manifesto nao corresponde ao host $HostName; nenhum registro foi removido."
  }
}

Remove-Item -Path $regKey -Recurse -Force
if (Test-Path -LiteralPath $manifestPath -PathType Leaf) {
  Remove-Item -LiteralPath $manifestPath -Force
}

Write-Output "Host desregistrado: $HostName"
