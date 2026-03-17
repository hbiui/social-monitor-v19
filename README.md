# 社媒竞对监控工具 v2.0

监控竞争对手在 YouTube、LinkedIn 等平台的最新动态，支持 AI 智能分析总结，并推送通知到 Telegram、Discord、邮件、浏览器。

---

## ✨ 功能特性

### 📡 监控功能
- 支持 **YouTube** 频道监控（RSS + API双模式）
- 支持 **LinkedIn** 账号监控（需配置 rss.app RSS链接）
- 定时自动检查，有新内容即时通知
- 多账号管理，拖拽排序

### 🤖 AI 分析功能（新增）
- **单条分析**：对某篇动态进行深度分析，提取核心信息
- **同账号多条分析**：分析一个账号的最近多篇动态，找出规律趋势
- **跨账号分析**：同时分析多个账号，对比差异、发现行业热点
- AI 分析结果支持一键发送到 Telegram/Discord/邮件/浏览器推送

### 🤖 支持的 AI 大模型
| 提供商 | 推荐模型 | 获取 API Key |
|--------|---------|--------------|
| 🌋 豆包（字节跳动）| doubao-1-5-pro-32k | [火山方舟控制台](https://console.volcengine.com/ark) |
| 🧠 智谱清言 | GLM-4-Plus | [智谱开放平台](https://open.bigmodel.cn) |
| 💎 Google Gemini | gemini-2.0-flash | [Google AI Studio](https://aistudio.google.com/app/apikey) |
| 🤖 Claude (Anthropic) | claude-sonnet-4-6 | [Anthropic Console](https://console.anthropic.com) |
| 🟢 OpenAI / 兼容接口 | gpt-4o | [OpenAI Platform](https://platform.openai.com) |

### 🔔 通知渠道
- 浏览器推送通知（无需配置）
- 📧 邮件（SMTP）
- ✈️ Telegram Bot
- 🎮 Discord Webhook

---

## 🚀 快速开始

### 前提条件
- 安装 [Node.js](https://nodejs.org/zh-cn/download/) v16 或更高版本

### 启动方式

**Windows：**
```
双击 启动工具-Windows.bat
```

**Mac / Linux：**
```bash
chmod +x 启动工具-Mac-Linux.sh
./启动工具-Mac-Linux.sh
```

**命令行方式：**
```bash
npm install      # 首次需要安装依赖
node server.js   # 启动服务
```

启动后在浏览器访问：**http://localhost:3000**

---

## ⚙️ 配置说明

### 1. AI 分析配置（设置 → AI分析）
1. 选择你想使用的 AI 提供商
2. 填入对应的 API Key
3. 选择模型（推荐使用默认推荐模型）
4. 点击「测试连接」验证是否正常
5. 可勾选「AI分析完成后自动发送通知」

### 2. 添加监控账号
- **YouTube**：粘贴频道主页URL（如 `https://www.youtube.com/@channelname`）
- **LinkedIn**：粘贴账号主页URL + 配置 rss.app RSS链接（LinkedIn需借助第三方RSS）

### 3. 如何进行 AI 分析
**单条分析：**
- 在任意动态右下角点击「🤖 AI分析」按钮

**同账号多条分析：**
- 在账号标题栏点击「🤖」图标，或
- 在账号帖子列表右上角点击「🤖 AI批量分析」

**跨账号分析：**
- 在首页顶部点击「🤖 跨账号AI分析」
- 选择要分析的账号和条数
- 点击「开始分析」

### 4. 代理配置（中国大陆用户）
YouTube 等平台在国内需通过代理访问，请在「设置 → 网络代理」填入本地代理地址。

---

## 📁 项目结构

```
social-monitor/
├── server.js          # 主服务器（API路由）
├── ai.js              # AI分析模块（多模型支持）
├── db.js              # 数据库操作（lowdb）
├── scheduler.js       # 定时检查调度器
├── notifications.js   # 通知模块（推送/邮件/TG/Discord）
├── proxy.js           # 代理配置
├── fetchers/
│   ├── youtube.js     # YouTube数据抓取
│   └── linkedin.js    # LinkedIn数据抓取
├── public/
│   ├── index.html     # 前端界面（单文件）
│   └── sw.js          # Service Worker（推送通知）
├── data/              # 数据存储目录（自动创建）
│   └── monitor.json   # 本地JSON数据库
└── package.json       # 依赖配置
```

---

## 🔧 自定义配置

支持 `.env` 文件配置端口等：

```env
PORT=3000
```

---

## 🛠 常见问题

**Q: 为什么YouTube显示"获取失败"？**  
A: YouTube RSS在中国大陆需代理。在设置中配置本地代理地址（如Clash默认：http://127.0.0.1:7890）。

**Q: LinkedIn只显示"页面变化"而不显示具体内容？**  
A: LinkedIn有登录墙，需通过 rss.app 生成RSS链接后在账号设置中填入。

**Q: AI分析提示"API Key未配置"？**  
A: 在设置页面的「🤖 AI分析」标签页填入对应提供商的 API Key 并保存。

**Q: AI分析的网络访问问题？**  
A: Gemini/Claude/OpenAI 在国内需要代理，请先在设置中配置代理。豆包和智谱清言可直连。

---

## 📄 License

MIT License
