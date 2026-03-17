@echo off
chcp 65001 > nul
title 社媒竞对监控工具

echo 🚀 社媒竞对监控工具
echo ================================

:: 检查 Node.js
node -v > nul 2>&1
if errorlevel 1 (
  echo ❌ 未检测到 Node.js，请先安装：
  echo    https://nodejs.org/zh-cn/download/
  pause
  exit /b 1
)

for /f "tokens=*" %%i in ('node -v') do echo ✅ Node.js %%i

:: 切换到脚本所在目录
cd /d "%~dp0"

:: 检查并安装依赖
if not exist "node_modules" (
  echo.
  echo 📦 首次运行，正在安装依赖包（需要网络，约1-3分钟）...
  call npm install
  if errorlevel 1 (
    echo ❌ 依赖安装失败，请检查网络后重试
    pause
    exit /b 1
  )
  echo ✅ 依赖安装完成
)

echo.
echo 🌟 正在启动服务...
echo 📡 服务启动后将自动打开浏览器（http://localhost:3000）
echo    按 Ctrl+C 可停止服务
echo ================================
echo.

node server.js

pause
