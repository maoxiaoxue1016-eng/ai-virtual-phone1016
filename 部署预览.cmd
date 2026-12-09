@echo off
chcp 65001 >nul
title 部署预览版（免费，不占 Netlify 额度）
cd /d "%~dp0"
set npm_config_registry=https://registry.npmmirror.com

if exist netlify-token.txt set /p NETLIFY_AUTH_TOKEN=<netlify-token.txt
if exist deploy-log.txt del deploy-log.txt

echo ==========================================================
echo  第 1 步：构建（约 5-10 分钟）
echo ==========================================================
call npx.cmd --yes netlify-cli@27.0.2 build > deploy-log.txt 2>&1
if errorlevel 1 (
  echo.
  echo 构建失败。下面是日志最后几行：
  powershell -NoProfile -Command "Get-Content deploy-log.txt -Tail 25"
  echo.
  pause
  exit /b 1
)
echo 构建完成。

echo.
echo ==========================================================
echo  第 2 步：上传预览（免费）
echo ==========================================================
call npx.cmd --yes netlify-cli@27.0.2 deploy --alias preview >> deploy-log.txt 2>&1
if errorlevel 1 (
  echo.
  echo 上传失败。下面是日志最后几行：
  powershell -NoProfile -Command "Get-Content deploy-log.txt -Tail 25"
  echo.
  pause
  exit /b 1
)

echo.
echo 上传完成。日志里的几个地址：
powershell -NoProfile -Command "Select-String -Path deploy-log.txt -Pattern 'https://' | ForEach-Object { $_.Line.Trim() }"
echo.
echo ==========================================================
echo  完成。手机 App 刷新后就是新版。
echo  日志在 deploy-log.txt
echo ==========================================================
pause