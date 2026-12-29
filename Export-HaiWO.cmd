@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
where node.exe >nul 2>&1 || set "PATH=D:\node;%ProgramFiles%\nodejs;%PATH%"
echo 请先保存工作并停止原 ERP 后台服务，再开始导出。
pause
node migration/export.mjs
pause
