@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
set "LAUNCHER=%~f0"
where node.exe >nul 2>&1 || set "PATH=D:\node;%ProgramFiles%\nodejs;%PATH%"
node -e "require('node:sqlite')" || goto fail
powershell.exe -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $file=Join-Path ([Environment]::GetFolderPath('Desktop')) 'HaiWO ERP.lnk'; if (!(Test-Path -LiteralPath $file)) { $s=(New-Object -ComObject WScript.Shell).CreateShortcut($file); $s.TargetPath=$env:LAUNCHER; $s.WorkingDirectory=(Get-Location).Path; $s.Save() }"
echo 正在检查 GitHub 更新，首次运行可能需要几分钟...
node update.cjs || goto fail
exit /b 0
:fail
echo 请检查 Node.js 22.13+、Git for Windows 和 GitHub 登录状态。
pause
exit /b 1
