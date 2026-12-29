@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

rem Resolve an absolute path: "if exist node" does not search PATH.
set "NODE_EXE="
for /f "delims=" %%N in ('where node.exe 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%N"
if not defined NODE_EXE if exist "D:\node\node.exe" set "NODE_EXE=D:\node\node.exe"
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" set "NODE_EXE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if not defined NODE_EXE (
  echo [错误] 未找到 Node.js，请安装 Node.js 22.13 或更新版本，或恢复 D:\node\node.exe
  goto :err
)
"%NODE_EXE%" -e "require('node:sqlite').DatabaseSync" >nul 2>nul
if errorlevel 1 (
  echo [错误] 当前 Node.js 不支持数据库，请使用 Node.js 22.13 或更新版本
  goto :err
)
for %%N in ("%NODE_EXE%") do set "NODE_DIR=%%~dpN"
set "PATH=%NODE_DIR%;%PATH%"

set "NPM_CLI=%NODE_DIR%node_modules\npm\bin\npm-cli.js"
if not exist "%NPM_CLI%" set "NPM_CLI=%NODE_DIR%..\node_modules\npm\bin\npm-cli.js"
if not exist "%NPM_CLI%" set "NPM_CLI=D:\node_modules\npm\bin\npm-cli.js"
if not exist "%NPM_CLI%" set "NPM_CLI=%~dp0server\node_modules\npm\bin\npm-cli.js"

set REGISTRY=https://registry.npmmirror.com

"%NODE_EXE%" -e "for (const p of ['express','ws']) require.resolve(p,{paths:['./server']})" >nul 2>nul
if errorlevel 1 (
  echo [1/3] 安装后端依赖...
  call :checkNpm || goto :err
  "%NODE_EXE%" "%NPM_CLI%" install --prefix server --registry=%REGISTRY% --no-audit --no-fund || goto :err
) else (
  echo [1/3] 后端依赖已就绪
)

"%NODE_EXE%" -e "for (const p of ['vite','@vitejs/plugin-vue','vue','vue-router','pinia','element-plus','echarts']) require.resolve(p,{paths:['./web']})" >nul 2>nul
if errorlevel 1 (
  echo [2/3] 安装前端依赖...
  call :checkNpm || goto :err
  "%NODE_EXE%" "%NPM_CLI%" install --prefix web --registry=%REGISTRY% --no-audit --no-fund || goto :err
) else (
  echo [2/3] 前端依赖已就绪
)

if not exist web\dist\index.html (
  echo [3/3] 构建前端页面...
  pushd web
  "%NODE_EXE%" node_modules\vite\bin\vite.js build || (popd & goto :err)
  popd
) else (
  echo [3/3] 前端已构建
)

echo.
"%NODE_EXE%" server\start-local.mjs
if errorlevel 1 goto :err
echo ERP 已在后台运行，可以关闭本窗口。
if not "%ERP_NO_BROWSER%"=="1" start "" http://127.0.0.1:3100
goto :eof

:checkNpm
if exist "%NPM_CLI%" exit /b 0
echo [错误] 缺少 npm，无法恢复依赖。请修复或重新安装 Node.js，并保留 npm 组件。
exit /b 1

:err
echo [错误] 执行失败，请检查上方输出
if not "%ERP_NO_PAUSE%"=="1" pause
exit /b 1
