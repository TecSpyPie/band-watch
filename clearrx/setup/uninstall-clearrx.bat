@echo off
setlocal EnableExtensions
title ClearRX by M3VRV ^& King Coder - Uninstall
set "DEST=%~dp0"
if "%DEST:~-1%"=="\" set "DEST=%DEST:~0,-1%"

echo.
choice /C YN /M "  Remove ClearRX by M3VRV & King Coder from this PC"
if errorlevel 2 exit /b 0

if exist "%~dp0ClearRX.exe" "%~dp0ClearRX.exe" --stop >nul 2>nul
taskkill /im ClearRX.exe /f >nul 2>nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0make-clearrx-shortcuts.ps1" -InstallDir "%DEST%" -Remove
rem Remove the entry in Settings > Apps (made by ClearRX-Setup.exe).
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\ClearRXM3vrv" /f >nul 2>nul

echo   ClearRX has been removed. Your settings (clearrx-settings.json) are deleted with the folder.
echo.
pause
rem Leave the folder before deleting it, including this file.
cd /d "%TEMP%"
(rmdir /s /q "%DEST%") 2>nul & exit /b 0
