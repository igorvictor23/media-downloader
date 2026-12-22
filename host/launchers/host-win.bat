@echo off
setlocal
set "DIR=%~dp0"
if exist "%DIR%..\bin\node.exe" (
  "%DIR%..\bin\node.exe" "%DIR%..\host.js" %*
) else (
  node "%DIR%..\host.js" %*
)
