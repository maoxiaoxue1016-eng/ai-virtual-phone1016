@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
title 只打包 App（不重新部署网页）
cd /d "%~dp0"

set "JAVA_HOME=C:\Users\86181\jdk17"
set "SDK=C:\Users\86181\AppData\Local\Android\Sdk"
if not exist "%SDK%\platforms" set "SDK=C:\Users\86181\Documents\Codex\2026-07-31\new-chat-2\work\ai-virtual-phone1016-main\.android-sdk"
set "ANDROID_HOME=%SDK%"
set "ANDROID_SDK_ROOT=%SDK%"
set "PATH=%JAVA_HOME%\bin;%PATH%"

set "SITE=https://preview--briony1016-1082.netlify.app"
echo App 打开的网址：%SITE%
echo.

(echo sdk.dir=%SDK:\=\\%) > "android-shell\local.properties"
set "SHELL_SITE_URL=%SITE%"
pushd android-shell
call gradlew.bat :app:assembleDebug --console=plain
if errorlevel 1 (
  popd
  echo [失败] App 编译没过，把这一屏发给 Codex。
  pause
  exit /b 1
)
popd

set "OUT=%~dp0小手机-新版.apk"
copy /y "android-shell\app\build\outputs\apk\debug\app-debug.apk" "%OUT%" >nul
echo.
echo 完成：%OUT%
explorer /select,"%OUT%"
pause