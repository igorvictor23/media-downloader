$ErrorActionPreference = "Stop"

$originalRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$hostName = "com.downframe.test$([guid]::NewGuid().ToString('N').Substring(0, 8))"
$tempParent = Join-Path ([System.IO.Path]::GetTempPath()) ("video downloader " + [char]0x00E3 + " $([guid]::NewGuid().ToString('N'))")
$tempRoot = Join-Path $tempParent "Projeto CI"
$registryPath = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$hostName"
$manifestPath = $null
$parentPid = $null
$parentProcess = $null
$hostProcess = $null

function Read-Exact {
  param(
    [System.IO.Stream]$Stream,
    [int]$Count,
    [int]$TimeoutMilliseconds = 10000
  )

  $buffer = New-Object byte[] $Count
  $offset = 0
  $deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMilliseconds)
  while ($offset -lt $Count) {
    $remaining = [int]($deadline - [DateTime]::UtcNow).TotalMilliseconds
    if ($remaining -le 0) {
      throw "Timeout aguardando resposta Native Messaging."
    }

    $readTask = $Stream.ReadAsync($buffer, $offset, $Count - $offset)
    if (-not $readTask.Wait($remaining)) {
      throw "Timeout aguardando resposta Native Messaging."
    }

    $read = $readTask.GetAwaiter().GetResult()
    if ($read -eq 0) {
      throw "Fim inesperado do stream Native Messaging."
    }
    $offset += $read
  }
  return ,$buffer
}

function Stop-ProcessTree {
  param(
    [int]$ProcessId,
    [switch]$IgnoreFailure
  )

  if ($ProcessId -le 0) {
    if (-not $IgnoreFailure) {
      throw "PID invalido para cleanup de arvore."
    }
    return
  }

  $startInfo = New-Object System.Diagnostics.ProcessStartInfo
  $startInfo.FileName = "$env:SystemRoot\System32\taskkill.exe"
  $startInfo.Arguments = "/PID $ProcessId /T /F"
  $startInfo.UseShellExecute = $false
  $startInfo.RedirectStandardOutput = $true
  $startInfo.RedirectStandardError = $true
  $startInfo.CreateNoWindow = $true

  $killer = New-Object System.Diagnostics.Process
  $killer.StartInfo = $startInfo
  try {
    if (-not $killer.Start()) {
      throw "Nao foi possivel iniciar taskkill."
    }

    $stdoutTask = $killer.StandardOutput.ReadToEndAsync()
    $stderrTask = $killer.StandardError.ReadToEndAsync()
    if (-not $killer.WaitForExit(10000)) {
      $killer.Kill()
      $killer.WaitForExit(2000) | Out-Null
      throw "Timeout executando taskkill para PID $ProcessId."
    }

    $stdout = $stdoutTask.GetAwaiter().GetResult()
    $stderr = $stderrTask.GetAwaiter().GetResult()
    if ($killer.ExitCode -ne 0 -and -not $IgnoreFailure) {
      throw "taskkill falhou para PID ${ProcessId}: $stderr $stdout"
    }
  } catch {
    if (-not $IgnoreFailure) {
      throw
    }
  } finally {
    $killer.Dispose()
  }
}

try {
  New-Item -ItemType Directory -Force -Path (Join-Path $tempRoot "host\launchers") | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $tempRoot "host\bin") | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $tempRoot "scripts") | Out-Null

  Copy-Item (Join-Path $originalRoot "host\host.js") (Join-Path $tempRoot "host\host.js") -Force
  Copy-Item (Join-Path $originalRoot "host\downloader.js") (Join-Path $tempRoot "host\downloader.js") -Force
  Copy-Item (Join-Path $originalRoot "host\launchers\host-win.bat") (Join-Path $tempRoot "host\launchers\host-win.bat") -Force
  Copy-Item (Join-Path $PSScriptRoot "register-win.ps1") (Join-Path $tempRoot "scripts\register-win.ps1") -Force
  Copy-Item (Join-Path $PSScriptRoot "unregister-win.ps1") (Join-Path $tempRoot "scripts\unregister-win.ps1") -Force
  $nodeForTest = (Get-Command "node.exe" -CommandType Application).Source
  Copy-Item $nodeForTest (Join-Path $tempRoot "host\bin\yt-dlp.exe") -Force
  Copy-Item $nodeForTest (Join-Path $tempRoot "host\bin\ffmpeg.exe") -Force

  Write-Host "[1/6] register-win.ps1"
  $tempRegister = Join-Path $tempRoot "scripts\register-win.ps1"
  $manifestPath = & $tempRegister -ExtensionId "abcdefghijklmnopabcdefghijklmnop" -HostName $hostName
  $manifestPath = $manifestPath.Trim()
  Write-Host "[1/6] registro concluido"

  Write-Host "[2/6] validacao JSON/HKCU"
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

  $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($manifest.name -ne $hostName) {
    throw "Nome registrado no manifesto diverge do nome temporario."
  }
  if (-not [System.IO.Path]::IsPathRooted($manifest.path)) {
    throw "Launcher no manifesto nao possui caminho absoluto."
  }
  if (-not (Test-Path -LiteralPath $manifest.path -PathType Leaf)) {
    throw "Launcher absoluto do manifesto nao existe."
  }

  $registeredManifest = (Get-Item -Path $registryPath).GetValue("")
  if ($registeredManifest -ne $manifestPath) {
    throw "O valor padrao (Default) da chave HKCU nao aponta para o manifesto esperado."
  }
  Write-Host "[2/6] JSON sem BOM e valor padrao HKCU validados"

  Write-Host "[3/6] ping via host-win.bat"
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
  $previousInputEncoding = [Console]::InputEncoding
  [Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
  try {
    if (-not $hostProcess.Start()) {
      throw "Nao foi possivel iniciar o launcher Windows."
    }
    $stderrTask = $hostProcess.StandardError.ReadToEndAsync()

    $ping = [System.Text.Encoding]::UTF8.GetBytes('{"type":"ping"}')
    $header = [BitConverter]::GetBytes([uint32]$ping.Length)
    if (-not [BitConverter]::IsLittleEndian) {
      [Array]::Reverse($header)
    }
    $hostProcess.StandardInput.BaseStream.Write($header, 0, 4)
    $hostProcess.StandardInput.BaseStream.Write($ping, 0, $ping.Length)
    $hostProcess.StandardInput.BaseStream.Flush()
    $hostProcess.StandardInput.Close()
  } finally {
    [Console]::InputEncoding = $previousInputEncoding
  }


  try {
    $responseHeader = Read-Exact $hostProcess.StandardOutput.BaseStream 4 10000
    $responseLength = [BitConverter]::ToUInt32($responseHeader, 0)
    if ($responseLength -lt 1 -or $responseLength -gt 1048576) {
      throw "Tamanho de resposta Native Messaging invalido."
    }
    $responsePayload = Read-Exact $hostProcess.StandardOutput.BaseStream ([int]$responseLength) 10000
    $response = [System.Text.Encoding]::UTF8.GetString($responsePayload) | ConvertFrom-Json

    if ($response.type -ne "pong") {
      throw "Resposta do launcher nao foi pong."
    }
    if (-not $hostProcess.WaitForExit(10000)) {
      throw "Timeout aguardando encerramento do host apos EOF."
    }

    $stderr = $stderrTask.GetAwaiter().GetResult()
    if ($stderr) {
      throw "Launcher escreveu diagnostico em stderr: $stderr"
    }
    if ($hostProcess.StandardOutput.BaseStream.ReadByte() -ne -1) {
      throw "stdout contem bytes extras apos o frame pong."
    }
  } catch {
    $pingError = $_.Exception.Message
    Stop-ProcessTree -ProcessId $hostProcess.Id -IgnoreFailure
    if (-not $hostProcess.WaitForExit(5000)) {
      $pingError += "; o processo host ainda nao encerrou apos taskkill."
    }
    $stderr = ""
    if ($stderrTask.Wait(1000)) {
      $stderr = $stderrTask.GetAwaiter().GetResult()
    } else {
      $stderr = "stderr permaneceu aberto apos taskkill."
    }
    throw "$pingError; stderr: $stderr"
  } finally {
    if ($hostProcess -and -not $hostProcess.HasExited) {
      Stop-ProcessTree -ProcessId $hostProcess.Id -IgnoreFailure
      $hostProcess.WaitForExit(5000) | Out-Null
    }
    if ($hostProcess) {
      $hostProcess.Dispose()
      $hostProcess = $null
    }
  }
  Write-Host "[3/6] ping Native Messaging validado"

  Write-Host "[4/6] desregistro seguro do host"
  $tempUnregister = Join-Path $tempRoot "scripts\unregister-win.ps1"
  & $tempUnregister -HostName $hostName | Out-Null
  if ((Test-Path -LiteralPath $registryPath) -or
      (Test-Path -LiteralPath $manifestPath)) {
    throw "O script de desregistro nao removeu somente o registro de teste esperado."
  }
  $manifestPath = $null
  Write-Host "[4/6] manifesto e chave HKCU removidos"

  Write-Host "[5/6] runtime Node para yt-dlp"
  $runtimeCheckCode = @'
const assert = require("node:assert/strict");
const { buildArgs } = require(process.argv[2]);

for (const nodeExecutable of [
  process.execPath,
  "C:\\Program Files\\Node.js\\Node 22\\node.exe",
  "C:\\Users\\Usuario Silva\\Aplicativos\\Node.js\\node.exe",
]) {
  const args = buildArgs("https://example.com/video", "mp4_best", nodeExecutable);
  const runtimeIndex = args.indexOf("--js-runtimes");
  assert.notEqual(runtimeIndex, -1);
  assert.equal(args[runtimeIndex + 1], `node:${nodeExecutable}`);
  assert.equal(args[runtimeIndex + 2], "--progress");
}
'@
  $runtimeCheckScript = Join-Path $tempRoot "check-node-runtime.js"
  [System.IO.File]::WriteAllText(
    $runtimeCheckScript,
    $runtimeCheckCode,
    (New-Object System.Text.UTF8Encoding($false))
  )
  & node $runtimeCheckScript (Join-Path $tempRoot "host\downloader.js")
  if ($LASTEXITCODE -ne 0) {
    throw "O argumento --js-runtimes nao preservou o caminho Node como um unico valor."
  }
  Write-Host "[5/6] runtime Node validado"

  Write-Host "[6/6] cancelamento/taskkill"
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
  $parentStdout = Join-Path $tempRoot "process-parent.stdout"
  $parentStderr = Join-Path $tempRoot "process-parent.stderr"
  $parentProcess = Start-Process -FilePath "node" -ArgumentList @(
    "`"$parentScript`"",
    "`"$childPidFile`""
  ) -PassThru -WindowStyle Hidden -RedirectStandardOutput $parentStdout -RedirectStandardError $parentStderr
  $parentPid = $parentProcess.Id

  $pidDeadline = [DateTime]::UtcNow.AddSeconds(10)
  while (-not (Test-Path -LiteralPath $childPidFile) -and [DateTime]::UtcNow -lt $pidDeadline) {
    Start-Sleep -Milliseconds 100
  }
  if (-not (Test-Path -LiteralPath $childPidFile)) {
    throw "Timeout aguardando PID do processo descendente."
  }
  $childPid = [int](Get-Content -LiteralPath $childPidFile -Raw)

  $cancelCode = @"
const d = require(process.argv[2]);
const child = { pid: Number(process.argv[3]) };
d.cancelProcessTree(child, (error) => {
  process.stderr.write(error.message + "\n");
  process.exitCode = 2;
});
"@
  $downloaderPath = Join-Path $tempRoot "host\downloader.js"
  $cancelScript = Join-Path $tempRoot "process-cancel.js"
  [System.IO.File]::WriteAllText(
    $cancelScript,
    $cancelCode,
    (New-Object System.Text.UTF8Encoding($false))
  )
  $nodeCommand = Get-Command "node.exe" -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $nodeCommand) {
    throw "node.exe nao encontrado no PATH."
  }
  $cancelPsi = New-Object System.Diagnostics.ProcessStartInfo
  $cancelPsi.FileName = $nodeCommand.Source
  $cancelPsi.Arguments = "`"$cancelScript`" `"$downloaderPath`" $parentPid"
  $cancelPsi.UseShellExecute = $false
  $cancelPsi.RedirectStandardOutput = $true
  $cancelPsi.RedirectStandardError = $true
  $cancelPsi.CreateNoWindow = $true
  $cancelPsi.WorkingDirectory = $tempRoot

  $cancelProcess = New-Object System.Diagnostics.Process
  $cancelProcess.StartInfo = $cancelPsi
  try {
    if (-not $cancelProcess.Start()) {
      throw "Nao foi possivel iniciar o processo de cancelamento."
    }
    $cancelStdoutTask = $cancelProcess.StandardOutput.ReadToEndAsync()
    $cancelStderrTask = $cancelProcess.StandardError.ReadToEndAsync()
    if (-not $cancelProcess.WaitForExit(15000)) {
      Stop-ProcessTree -ProcessId $cancelProcess.Id -IgnoreFailure
      $cancelProcess.WaitForExit(5000) | Out-Null
      throw "Timeout aguardando a rotina taskkill."
    }
    $cancelOutput = if ($cancelStdoutTask.Wait(2000)) { $cancelStdoutTask.GetAwaiter().GetResult() } else { "stdout permaneceu aberto." }
    $cancelError = if ($cancelStderrTask.Wait(2000)) { $cancelStderrTask.GetAwaiter().GetResult() } else { "stderr permaneceu aberto." }
    if ($cancelProcess.ExitCode -ne 0) {
      $exitCodeText = if ($null -eq $cancelProcess.ExitCode) { "nulo" } else { [string]$cancelProcess.ExitCode }
      throw "taskkill no processo de teste retornou erro (exitCode=$exitCodeText): stderr=[$cancelError] stdout=[$cancelOutput]"
    }
  } finally {
    if ($cancelProcess) {
      $cancelProcess.Dispose()
      $cancelProcess = $null
    }
  }


  $treeDeadline = [DateTime]::UtcNow.AddSeconds(10)
  do {
    $parentAlive = Get-CimInstance Win32_Process -Filter "ProcessId = $parentPid" -ErrorAction SilentlyContinue
    $childAlive = Get-CimInstance Win32_Process -Filter "ProcessId = $childPid" -ErrorAction SilentlyContinue
    if (-not $parentAlive -and -not $childAlive) {
      break
    }
    Start-Sleep -Milliseconds 200
  } while ([DateTime]::UtcNow -lt $treeDeadline)

  if ($parentAlive -or $childAlive) {
    throw "Processo pai ou descendente permaneceu ativo apos taskkill."
  }
  if (-not $parentProcess.WaitForExit(5000)) {
    throw "Timeout confirmando encerramento do processo pai."
  }
  Write-Host "[6/6] processo pai e descendente encerrados"

  Write-Host "Windows integration smoke test passed."
}
finally {
  Write-Host "[cleanup] limpeza"
  if ($hostProcess -and -not $hostProcess.HasExited) {
    Stop-ProcessTree -ProcessId $hostProcess.Id -IgnoreFailure
    $hostProcess.WaitForExit(5000) | Out-Null
  }
  if ($parentProcess -and -not $parentProcess.HasExited) {
    Stop-ProcessTree -ProcessId $parentPid -IgnoreFailure
    $parentProcess.WaitForExit(5000) | Out-Null
  }
  if (Test-Path -LiteralPath $registryPath) {
    & reg.exe delete "HKCU\Software\Google\Chrome\NativeMessagingHosts\$hostName" /f | Out-Null
  }
  if ($manifestPath -and (Test-Path -LiteralPath $manifestPath)) {
    Remove-Item -LiteralPath $manifestPath -Force -Confirm:$false
  }
  if (Test-Path -LiteralPath $tempRoot) {
    Remove-Item -LiteralPath $tempRoot -Recurse -Force -Confirm:$false
  }
  if (Test-Path -LiteralPath $tempParent) {
    Remove-Item -LiteralPath $tempParent -Recurse -Force -Confirm:$false
  }
  Write-Host "[cleanup] concluida"
}
