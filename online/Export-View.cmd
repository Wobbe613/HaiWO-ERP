@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
where node.exe >nul 2>&1 || set "PATH=D:\node;%ProgramFiles%\nodejs;%PATH%"
node export.mjs
if errorlevel 1 echo 导出失败。请确认 Node 24 已安装、当前目录有 server\data，且没有旧的 HaiWO-view.json。
pause
