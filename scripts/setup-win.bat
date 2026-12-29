@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-host-win.ps1" %*
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo Ocorreu um erro durante a configuracao do DownFrame ^(codigo %EXIT_CODE%^).
  pause
  exit /b %EXIT_CODE%
)
echo.
echo Configuracao concluida. Voce ja pode fechar esta janela.
pause
