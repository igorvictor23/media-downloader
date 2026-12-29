param(
  [string]$ExtensionId
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.IO.Compression.FileSystem

if ([string]::IsNullOrWhiteSpace($ExtensionId) -and -not [string]::IsNullOrWhiteSpace($env:CHROME_EXTENSION_ID)) {
  $ExtensionId = $env:CHROME_EXTENSION_ID.Trim()
}

if (-not [string]::IsNullOrWhiteSpace($ExtensionId) -and $ExtensionId -notmatch '^[a-zA-Z0-9]+$') {
  throw "ID da extensao invalido."
}

$rawArch = $env:PROCESSOR_ARCHITEW6432
if ([string]::IsNullOrWhiteSpace($rawArch)) {
  $rawArch = $env:PROCESSOR_ARCHITECTURE
}
if ([string]::IsNullOrWhiteSpace($rawArch)) {
  throw "Nao foi possivel identificar a arquitetura do Windows."
}

switch ($rawArch.ToUpperInvariant()) {
  "AMD64" {
    $ytDlpAsset = "yt-dlp.exe"
    $nodeArch = "x64"
    $ffmpegAsset = "ffmpeg-master-latest-win64-gpl.zip"
  }
  "ARM64" {
    $ytDlpAsset = "yt-dlp_arm64.exe"
    $nodeArch = "arm64"
    $ffmpegAsset = "ffmpeg-master-latest-winarm64-gpl.zip"
  }
  default {
    throw "Arquitetura Windows nao suportada automaticamente: $rawArch"
  }
}

if ([string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
  throw "Variavel de ambiente LOCALAPPDATA nao encontrada."
}

$sourceDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$installDir = Join-Path $env:LOCALAPPDATA "DownFrame"
$binDir = Join-Path $installDir "host\bin"

$requiredFiles = @(
  "host\host.js",
  "host\downloader.js",
  "host\launchers\host-win.bat",
  "scripts\register-win.ps1",
  "scripts\unregister-win.ps1",
  "scripts\install-host-win.ps1"
)

foreach ($relPath in $requiredFiles) {
  $fullPath = Join-Path $sourceDir $relPath
  if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
    throw "Arquivo esperado nao encontrado: $fullPath"
  }
}

function Invoke-DownloadFile {
  param(
    [Parameter(Mandatory = $true)][string]$Url,
    [Parameter(Mandatory = $true)][string]$Destination
  )

  $prevProgress = $ProgressPreference
  $ProgressPreference = "SilentlyContinue"
  try {
    for ($attempt = 1; $attempt -le 3; $attempt++) {
      try {
        Invoke-WebRequest -Uri $Url -OutFile $Destination -UseBasicParsing -ErrorAction Stop
        return
      } catch {
        if (Test-Path -LiteralPath $Destination -PathType Leaf) {
          Remove-Item -LiteralPath $Destination -Force -ErrorAction SilentlyContinue
        }
        if ($attempt -ge 3) {
          throw
        }
        Start-Sleep -Seconds 2
      }
    }
  } finally {
    $ProgressPreference = $prevProgress
  }
}

function Assert-Sha256 {
  param(
    [Parameter(Mandatory = $true)][string]$FilePath,
    [Parameter(Mandatory = $true)][string]$SumsPath,
    [Parameter(Mandatory = $true)][string]$AssetName
  )

  $expected = $null
  foreach ($line in (Get-Content -LiteralPath $SumsPath -Encoding UTF8)) {
    $trimmed = $line.Trim()
    if ($trimmed -match '^([0-9a-fA-F]{64})\s+\*?(?:\./)?(.+)$') {
      if ($Matches[2].Trim() -eq $AssetName) {
        $expected = $Matches[1].ToLowerInvariant()
        break
      }
    }
  }

  if (-not $expected) {
    throw "Checksum de $AssetName nao encontrado em $SumsPath."
  }

  $actual = (Get-FileHash -LiteralPath $FilePath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $expected) {
    throw "Checksum SHA-256 invalido para $AssetName. Esperado: $expected. Recebido: $actual."
  }
}

function Expand-ZipBinary {
  param(
    [Parameter(Mandatory = $true)][string]$ZipPath,
    [Parameter(Mandatory = $true)][string]$EntryPattern,
    [Parameter(Mandatory = $true)][string]$Destination
  )

  $archive = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
  try {
    $entry = $archive.Entries | Where-Object {
      ($_.FullName -replace '\\', '/') -match $EntryPattern
    } | Select-Object -First 1

    if (-not $entry) {
      throw "Arquivo esperado ($EntryPattern) nao encontrado dentro de $ZipPath."
    }

    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $Destination, $true)
  } finally {
    $archive.Dispose()
  }
}

function Test-NodeValid {
  param([string]$Candidate)

  if ([string]::IsNullOrWhiteSpace($Candidate) -or -not (Test-Path -LiteralPath $Candidate -PathType Leaf)) {
    return $false
  }

  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $version = & $Candidate --version 2>$null
    $exitCode = $LASTEXITCODE
  } catch {
    return $false
  } finally {
    $ErrorActionPreference = $prevEap
  }

  if ($exitCode -ne 0) {
    return $false
  }
  return ($version -match '^[vV]?(\d+)\.' -and [int]$Matches[1] -ge 22)
}

function Install-NodeIfMissing {
  param([Parameter(Mandatory = $true)][string]$TmpDir)

  $localNode = Join-Path $binDir "node.exe"
  if (Test-NodeValid $localNode) {
    $ver = & $localNode --version
    Write-Host "[node] Reaproveitando local: $localNode ($ver)"
    return
  }

  $systemNode = Get-Command "node.exe" -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($systemNode -and (Test-NodeValid $systemNode.Source)) {
    $ver = & $systemNode.Source --version
    Write-Host "[node] Reaproveitando sistema: $($systemNode.Source) ($ver)"
    return
  }

  Write-Host "[node] Node.js 22+ nao encontrado; baixando versao portatil..."
  $baseUrl = "https://nodejs.org/dist/latest-v22.x"
  $sumsFile = Join-Path $TmpDir "node-SHASUMS256.txt"
  Invoke-DownloadFile -Url "$baseUrl/SHASUMS256.txt" -Destination $sumsFile

  $assetRegex = '^[0-9a-fA-F]{64}\s+\*?(node-v22\.\d+\.\d+-win-' + [regex]::Escape($nodeArch) + '\.zip)$'
  $archiveName = $null
  foreach ($line in (Get-Content -LiteralPath $sumsFile -Encoding UTF8)) {
    if ($line.Trim() -match $assetRegex) {
      $archiveName = $Matches[1]
      break
    }
  }

  if (-not $archiveName) {
    throw "Nao foi possivel localizar o pacote Node.js 22 para $nodeArch."
  }

  $archivePath = Join-Path $TmpDir $archiveName
  $tempNode = Join-Path $TmpDir "node.exe"
  Invoke-DownloadFile -Url "$baseUrl/$archiveName" -Destination $archivePath
  Assert-Sha256 -FilePath $archivePath -SumsPath $sumsFile -AssetName $archiveName
  Expand-ZipBinary -ZipPath $archivePath -EntryPattern '^[^/]+/node\.exe$' -Destination $tempNode

  if (-not (Test-NodeValid $tempNode)) {
    throw "O node.exe baixado nao passou na validacao de versao."
  }

  Copy-Item -LiteralPath $tempNode -Destination $localNode -Force
  $ver = & $localNode --version
  Write-Host "[node] Instalado em $localNode ($ver)"
}

function Install-FfmpegIfMissing {
  param([Parameter(Mandatory = $true)][string]$TmpDir)

  $localFfmpeg = Join-Path $binDir "ffmpeg.exe"
  if (Test-Path -LiteralPath $localFfmpeg -PathType Leaf) {
    Write-Host "[ffmpeg] Reaproveitando local: $localFfmpeg"
    return
  }

  $systemFfmpeg = Get-Command "ffmpeg.exe" -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($systemFfmpeg) {
    Write-Host "[ffmpeg] Reaproveitando sistema: $($systemFfmpeg.Source)"
    return
  }

  Write-Host "[ffmpeg] FFmpeg nao encontrado; baixando build estatico..."
  $baseUrl = "https://github.com/BtbN/FFmpeg-Builds/releases/latest/download"
  $sumsFile = Join-Path $TmpDir "ffmpeg-checksums.sha256"
  $archivePath = Join-Path $TmpDir $ffmpegAsset
  $tempFfmpeg = Join-Path $TmpDir "ffmpeg.exe"

  Invoke-DownloadFile -Url "$baseUrl/checksums.sha256" -Destination $sumsFile
  Invoke-DownloadFile -Url "$baseUrl/$ffmpegAsset" -Destination $archivePath
  Assert-Sha256 -FilePath $archivePath -SumsPath $sumsFile -AssetName $ffmpegAsset
  Expand-ZipBinary -ZipPath $archivePath -EntryPattern '/bin/ffmpeg\.exe$' -Destination $tempFfmpeg

  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    & $tempFfmpeg -version 2>$null | Out-Null
    $exitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prevEap
  }
  if ($exitCode -ne 0) {
    throw "O ffmpeg.exe baixado nao passou na validacao."
  }

  Copy-Item -LiteralPath $tempFfmpeg -Destination $localFfmpeg -Force
  Write-Host "[ffmpeg] Instalado em $localFfmpeg"
}

function Install-YtDlp {
  param([Parameter(Mandatory = $true)][string]$TmpDir)

  Write-Host "[yt-dlp] Baixando/atualizando binario local ($ytDlpAsset)..."
  $baseUrl = "https://github.com/yt-dlp/yt-dlp/releases/latest/download"
  $sumsFile = Join-Path $TmpDir "yt-dlp-SHA2-256SUMS"
  $tempBin = Join-Path $TmpDir $ytDlpAsset
  $localYtDlp = Join-Path $binDir "yt-dlp.exe"

  Invoke-DownloadFile -Url "$baseUrl/SHA2-256SUMS" -Destination $sumsFile
  Invoke-DownloadFile -Url "$baseUrl/$ytDlpAsset" -Destination $tempBin
  Assert-Sha256 -FilePath $tempBin -SumsPath $sumsFile -AssetName $ytDlpAsset

  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $version = & $tempBin --version 2>$null
    $exitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prevEap
  }
  if ($exitCode -ne 0) {
    throw "O $ytDlpAsset baixado nao passou na validacao."
  }
  if ($version -is [array]) {
    $version = $version | Select-Object -First 1
  }

  Copy-Item -LiteralPath $tempBin -Destination $localYtDlp -Force
  Write-Host "[yt-dlp] Instalado em $localYtDlp (versao $version)"
}

New-Item -ItemType Directory -Force -Path (Join-Path $installDir "host\launchers") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $installDir "scripts") | Out-Null
New-Item -ItemType Directory -Force -Path $binDir | Out-Null

$sourceReal = [System.IO.Path]::GetFullPath($sourceDir).TrimEnd('\')
$installReal = [System.IO.Path]::GetFullPath($installDir).TrimEnd('\')

if ($sourceReal -ne $installReal) {
  Write-Host "[setup] Copiando arquivos do host para $installDir"
  foreach ($relPath in $requiredFiles) {
    $src = Join-Path $sourceDir $relPath
    $dst = Join-Path $installDir $relPath
    [System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($dst)) | Out-Null
    Copy-Item -LiteralPath $src -Destination $dst -Force
  }
}

$tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("downframe-setup-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
try {
  Install-NodeIfMissing -TmpDir $tmpDir
  Install-FfmpegIfMissing -TmpDir $tmpDir
  Install-YtDlp -TmpDir $tmpDir
} finally {
  if (Test-Path -LiteralPath $tmpDir) {
    Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}

Write-Host "[setup] Registrando host nativo..."
$registerScript = Join-Path $installDir "scripts\register-win.ps1"
if (-not [string]::IsNullOrWhiteSpace($ExtensionId)) {
  & $registerScript -ExtensionId $ExtensionId -AllowRelocate | Out-Null
} else {
  & $registerScript -AllowRelocate | Out-Null
}
Write-Host "[setup] Concluido em $installDir"
