@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
title 一键更新 + 打包小手机
cd /d "%~dp0"

set "JAVA_HOME=C:\Users\86181\jdk17"
if not exist "%JAVA_HOME%\bin\java.exe" (
  echo [错误] 找不到 Java 17：%JAVA_HOME%
  echo 把这一屏发给 Codex。
  pause
  exit /b 1
)

set "SDK=C:\Users\86181\AppData\Local\Android\Sdk"
if not exist "%SDK%\platforms" set "SDK=C:\Users\86181\Documents\Codex\2026-07-31\new-chat-2\work\ai-virtual-phone1016-main\.android-sdk"
if not exist "%SDK%\platforms" (
  echo [错误] 找不到安卓 SDK。
  pause
  exit /b 1
)
set "ANDROID_HOME=%SDK%"
set "ANDROID_SDK_ROOT=%SDK%"
set "PATH=%JAVA_HOME%\bin;%PATH%"

set "SITE=https://preview--briony1016-1082.netlify.app"
echo.
echo App 里打开的网址（默认这个预览站，永远跟着最新部署走）：
echo     %SITE%
echo.
set "NEWURL="
set /p "NEWURL=直接回车＝用上面的；想换就粘贴新网址再回车："
if not "%NEWURL%"=="" set "SITE=%NEWURL%"

echo.
echo ================== 第 1 步：部署网页（约 5-10 分钟）==================
set "npm_config_registry=https://registry.npmmirror.com"
if exist netlify-token.txt set /p NETLIFY_AUTH_TOKEN=<netlify-token.txt
call npx.cmd --yes netlify-cli@27.0.2 build
if errorlevel 1 (
  echo.
  echo [失败] 网页构建没过，把这一屏发给 Codex。
  pause
  exit /b 1
)
call npx.cmd --yes netlify-cli@27.0.2 deploy --alias preview
if errorlevel 1 (
  echo.
  echo [失败] 网页部署没过，把这一屏发给 Codex。
  pause
  exit /b 1
)

echo.
echo ================== 第 2 步：打包 App（第一次约 5-15 分钟）==================
(echo sdk.dir=%SDK:\=\\%) > "android-shell\local.properties"
set "SHELL_SITE_URL=%SITE%"
pushd android-shell
call gradlew.bat :app:assembleDebug --console=plain
if errorlevel 1 (
  popd
  echo.
  echo [失败] App 编译没过，把这一屏发给 Codex。
  pause
  exit /b 1
)
popd

set "OUT=%~dp0小手机-新版.apk"
copy /y "android-shell\app\build\outputs\apk\debug\app-debug.apk" "%OUT%" >nul
if errorlevel 1 (
  echo [失败] 没找到打出来的 apk。
  pause
  exit /b 1
)

echo.
echo ==========================================================
echo  完成！安装包在这里：
echo     %OUT%
echo.
echo  传到手机点开装（首次要允许“未知来源”）。
echo  以后只改网页的话，跑一次“部署预览.cmd”就行，不用重装 App。
echo ==========================================================
explorer /select,"%OUT%"
pause