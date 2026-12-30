@echo off
setlocal
pushd "%~dp0.."
if errorlevel 1 goto incomplete
chcp 65001 >nul
set "NMPM_NODE=runtime\node.exe"
if not exist "%NMPM_NODE%" (
  where.exe node.exe >nul 2>nul
  if errorlevel 1 goto incomplete
  set "NMPM_NODE=node.exe"
)
if not exist "node_modules\qrcode\package.json" goto incomplete
if not exist "node_modules\pdfjs-dist\build\pdf.min.mjs" goto incomplete
if exist ".env" (
  "%NMPM_NODE%" --env-file=.env scripts\start-desktop.js %*
) else (
  "%NMPM_NODE%" scripts\start-desktop.js %*
)
set "NMPM_EXIT=%ERRORLEVEL%"
popd
if not "%NMPM_EXIT%"=="0" if not "%NMPM_NO_BROWSER%"=="1" pause
exit /b %NMPM_EXIT%

:incomplete
echo Goi NMPM khong day du. Hay giai nen toan bo tep ZIP va mo nut tu thu muc da giai nen.
if not "%NMPM_NO_BROWSER%"=="1" pause
exit /b 1
