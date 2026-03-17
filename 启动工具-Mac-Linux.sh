#!/bin/bash
# 社媒竞对监控工具 - 启动脚本 (Mac/Linux)
cd "$(dirname "$0")"

echo "🚀 社媒竞对监控工具"
echo "================================"

# 检查 Node.js
if ! command -v node &> /dev/null; then
  echo "❌ 未检测到 Node.js，请先安装："
  echo "   https://nodejs.org/zh-cn/download/"
  read -p "按任意键退出..." 
  exit 1
fi

echo "✅ Node.js $(node -v)"

# 检查并安装依赖
if [ ! -d "node_modules" ]; then
  echo ""
  echo "📦 首次运行，正在安装依赖包（需要网络，约1-3分钟）..."
  npm install
  if [ $? -ne 0 ]; then
    echo "❌ 依赖安装失败，请检查网络后重试"
    read -p "按任意键退出..."
    exit 1
  fi
  echo "✅ 依赖安装完成"
fi

echo ""
echo "🌟 正在启动服务..."
echo "📡 服务启动后将自动打开浏览器（http://localhost:3000）"
echo "   按 Ctrl+C 可停止服务"
echo "================================"
echo ""

node server.js
