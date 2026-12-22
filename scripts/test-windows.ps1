$ErrorActionPreference = "Stop"

$originalRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$hostName = "com.seuprojeto.test$([guid]::NewGuid().ToString('N').Substring(0, 8))"
$tempParent = Join-Path ([System.IO.Path]::GetTempPath()) "video downloader ã"
$tempRoot = Join-Path $tempParent "Projeto CI"
$registryPath = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$hostName"
$parentPid = $null
$parentProcess = $null

function Read-Exact {
  param(
    [System.IO.Stream]$Stream,
    [int]$Count
  )

  $buffer = New-Object byte[] $Count
  $offset = 0
  while ($offset -lt $Count) {
    $read = $Stream.Read($buffer, $offset, $Count - $offset)
    if ($read -eq 0) {
      throw "Fim inesperado do stream."
    }
    $offset += $read
  }
  return $buffer
}

try {
  New-Item -ItemType Directory -Force -Path (Join-Path $tempRoot "host\launchers") | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $tempRoot "scripts") | Out-Null

  Copy-Item (Join-Path $originalRoot "host\host.js") (Join-Path $tempRoot "host\host.js") -Force
  Copy-Item (Join-Path $originalRoot "host\downloader.js") (Join-Path $tempRoot "host\downloader.js") -Force
  Copy-Item (Join-Path $originalRoot "host\launchers\host-win.bat") (Join-Path $tempRoot "host\launchers\host-win.bat") -Force
  Copy-Item (Join-Path $PSScriptRoot "register-win.ps1") (Join-Path $tempRoot "scripts\register-win.ps1") -Force

  $tempRegister = Join-Path $tempRoot "scripts\register-win.ps1"
  $manifestPath = & $tempRegister -ExtensionId "abcdefghijklmnopabcdefghijklmnop" -HostName $hostName
  $manifestPath = $manifestPath.Trim()

  if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
    throw "Manifesto temporario nao foi criado."
  }

  $manifestBytes = [System.IO.File]::ReadAllBytes($manifestPath)
  if ($manifestBytes.Length -ge 3 -and
      $manifestBytes[0] -eq 239 -and
      $manifestBytes[1] -eq 187 -and
      $manifestBytes[2] -eq 191) {
    throw "Manifesto contem BOM UTF-8."
  }

  $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
  if ($manifest.name -ne $hostName) {
    throw "Nome registrado no manifesto diverge do nome temporario."
  }
  if (-not [System.IO.Path]::IsPathRooted($manifest.path)) {
    throw "Launcher no manifesto nao possui caminho absoluto."
  }
  if (-not (Test-Path -LiteralPath $manifest.path -PathType Leaf)) {
    throw "Launcher absoluto do manifesto nao existe."
  }

  $registryOutput = & reg.exe query "HKCU\Software\Google\Chrome\NativeMessagingHosts\$hostName" /ve 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Chave temporaria nao foi encontrada no HKCU."
  }
  $registryText = $registryOutput -join [Environment]::NewLine
  if ($registryText -notmatch [regex]::Escape($manifestPath)) {
    throw "O valor padrao (Default) da chave HKCU nao aponta para o manifesto esperado."
  }

  $batPath = Join-Path $tempRoot "host\launchers\host-win.bat"
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = "$env:SystemRoot\System32\cmd.exe"
  $psi.Arguments = "/d /c `"`"$batPath`" --parent-window=0`""
  $psi.UseShellExecute = $false
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  $psi.WorkingDirectory = $tempRoot

  $hostProcess = New-Object System.Diagnostics.Process
  $hostProcess.StartInfo = $psi
  if (-not $hostProcess.Start()) {
    throw "Nao foi possivel iniciar o launcher Windows."
  }

  $ping = [System.Text.Encoding]::UTF8.GetBytes(
    '{"type":"ping","parentWindow":"0"}'
  )
  $header = [BitConverter]::GetBytes([uint32]$ping.Length)
  if (-not [BitConverter]::IsLittleEndian) {
    [Array]::Reverse($header)
  }
  $hostProcess.StandardInput.BaseStream.Write($header, 0, 4)
  $hostProcess.StandardInput.BaseStream.Write($ping, 0, $ping.Length)
  $hostProcess.StandardInput.BaseStream.Flush()

  $responseHeader = Read-Exact $hostProcess.StandardOutput.BaseStream 4
  $responseLength = [BitConverter]::ToUInt32($responseHeader, 0)
  if ($responseLength -lt 1 -or $responseLength -gt 1048576) {
    throw "Tamanho de resposta Native Messaging invalido."
  }
  $responsePayload = Read-Exact $hostProcess.StandardOutput.BaseStream ([int]$responseLength)
  $response = [System.Text.Encoding]::UTF8.GetString($responsePayload) | ConvertFrom-Json

  if ($response.type -ne "pong") {
    throw "Resposta do launcher nao foi pong."
  }

  $stderr = $hostProcess.StandardError.ReadToEnd()
  if ($stderr) {
    throw "Launcher escreveu diagnostico em stderr no teste: $stderr"
  }

  $hostProcess.StandardInput.Close()
  $hostProcess.WaitForExit(5000) | Out-Null
  $hostProcess.Dispose()

  $childPidFile = Join-Path $tempRoot "process-tree-child.pid"
  $parentCode = @"
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
fs.writeFileSync(process.argv[2], String(child.pid), "utf8");
setInterval(() => {}, 1000);
"@
  $parentScript = Join-Path $tempRoot "process-parent.js"
  [System.IO.File]::WriteAllText(
    $parentScript,
    $parentCode,
    (New-Object System.Text.UTF8Encoding($false))
  )
  $parentProcess = Start-Process -FilePath "node" -ArgumentList @(
    "`"$parentScript`"",
    "`"$childPidFile`""
  ) -PassThru -WindowStyle Hidden
  $parentPid = $parentProcess.Id
  Start-Sleep -Milliseconds 500

  if (-not (Test-Path -LiteralPath $childPidFile)) {
    throw "PID do processo descendente nao foi criado."
  }
  $childPid = [int](Get-Content -LiteralPath $childPidFile -Raw)

  $cancelCode = @"
const d = require(process.argv[2]);
const child = { pid: Number(process.argv[3]) };
d.cancelProcessTree(child, (error) => {
  process.stderr.write(error.message + "\n");
  process.exit(2);
});
"@
  $downloaderPath = Join-Path $tempRoot "host\downloader.js"
$cancelScript = Join-Path $tempRoot "process-cancel.js"
[System.IO.File]::WriteAllText(
  $cancelScript,
  $cancelCode,
  (New-Object System.Text.UTF8Encoding($false))
)
  $cancelProcess = Start-Process -FilePath "node" -ArgumentList @(
  "`"$cancelScript`"",
    "`"$downloaderPath`"",
    $parentPid
  ) -PassThru -Wait -WindowStyle Hidden
  if ($cancelProcess.ExitCode -ne 0) {
    throw "taskkill no processo de teste retornou erro."
  }
  Start-Sleep -Milliseconds 1200

  foreach ($pidToCheck in @($parentPid, $childPid)) {
    $alive = Get-CimInstance Win32_Process -Filter "ProcessId = $pidToCheck" -ErrorAction SilentlyContinue
    if ($alive) {
      throw "Processo de teste permanece ativo: $pidToCheck"
    }
  }

  Write-Output "Windows integration smoke test passed."
}
finally {
  if ($parentProcess -and -not $parentProcess.HasExited) {
    & taskkill.exe /PID $parentPid /T /F | Out-Null
  }
  if (Test-Path -LiteralPath $registryPath) {
    Remove-Item -Recurse -Force -LiteralPath $registryPath
  }
  if (Test-Path -LiteralPath $tempRoot) {
    Remove-Item -Recurse -Force -LiteralPath $tempRoot
  }
  if (Test-Path -LiteralPath $tempParent) {
    Remove-Item -Recurse -Force -LiteralPath $tempParent
  }
}
