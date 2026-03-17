require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const db = require('./db');
const { fetchYouTube } = require('./fetchers/youtube');
const { fetchLinkedIn } = require('./fetchers/linkedin');
const { initVapidKeys, getSettings, sendTelegramNotification, sendDiscordNotification, sendEmailNotification, sendPushNotification, sendDingtalkRobotNotification, sendDingtalkWorkNotification } = require('./notifications');
const { startScheduler, runAllChecks, checkAccount } = require('./scheduler');
const { analyzeWithAI, getAISettings } = require('./ai');

const app = express();
const PORT = process.env.PORT || 3000;
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// === Accounts ===
app.get('/api/accounts', (req, res) => res.json(db.getAccounts()));

app.post('/api/accounts', async (req, res) => {
  const { platform, url, display_count, rss_url } = req.body;
  if (!platform || !url) return res.status(400).json({ error: '平台和URL为必填项' });
  const count = parseInt(display_count) || 10;
  let name = '', avatar = '', description = '', accountId = '', warning = '', initialPosts = [];
  try {
    if (platform === 'youtube') {
      const result = await fetchYouTube(url, count);
      if (!result.success && !result.channelId) return res.status(400).json({ error: result.error || 'YouTube账号解析失败' });
      accountId = result.channelId || '';
      name = result.channelTitle || url.split('/').pop().replace('@','') || url;
      avatar = result.channelAvatar || '';
      initialPosts = result.items || [];
      warning = result.warning || (result.success ? '' : result.error) || '';
    } else if (platform === 'linkedin') {
      const result = await fetchLinkedIn(url, count, rss_url || '');
      if (!result.success && !result.partial) return res.status(400).json({ error: result.error || 'LinkedIn账号解析失败' });
      accountId = result.accountId || url.split('/').filter(Boolean).pop();
      name = result.name || accountId;
      name = name.replace(/\s*[|｜]\s*(LinkedIn|Twitter|Facebook|Instagram|YouTube)[^|]*$/i, '').trim();
      avatar = result.avatar || '';
      description = result.description || '';
      initialPosts = result.items || [];
      warning = result.warning || '';
    }
    if (db.getAccountByPlatformAndAccountId(platform, accountId)) return res.status(409).json({ error: '该账号已在监控列表中' });
    const id = uuidv4();
    db.insertAccount({ id, platform, name, account_id: accountId, url, rss_url: rss_url || '', avatar, description, display_count: count, enabled: true, last_checked: new Date().toISOString(), last_post_id: '' });
    for (const item of initialPosts) {
      const postId = `${platform}-${item.id || item.url}`;
      db.insertPost({ id: postId, account_id: id, platform, title: (item.title||'').slice(0,500), content: (item.content||'').slice(0,2000), url: item.url, thumbnail: item.thumbnail||'', published_at: item.published_at||new Date().toISOString(), is_new: false });
    }
    if (initialPosts.length > 0) db.updateAccount(id, { last_post_id: `${platform}-${initialPosts[0].id||initialPosts[0].url}` });
    res.json({ account: db.getAccount(id), posts: db.getPosts({ account_id: id, limit: count }), warning });
  } catch (e) {
    console.error('Add account error:', e);
    res.status(500).json({ error: e.message });
  }
});

app.put('/api/accounts/:id', (req, res) => {
  const updates = {};
  if (req.body.enabled !== undefined) updates.enabled = !!req.body.enabled;
  if (req.body.display_count) updates.display_count = parseInt(req.body.display_count);
  if (req.body.name) updates.name = req.body.name;
  if (req.body.rss_url !== undefined) updates.rss_url = req.body.rss_url;
  db.updateAccount(req.params.id, updates);
  res.json({ success: true });
});

app.delete('/api/accounts/:id', (req, res) => {
  db.deletePosts(req.params.id);
  db.deleteNotificationsByAccount(req.params.id);
  db.deleteAccount(req.params.id);
  res.json({ success: true });
});

app.post('/api/accounts/:id/check', async (req, res) => {
  const account = db.getAccount(req.params.id);
  if (!account) return res.status(404).json({ error: '账号不存在' });
  await checkAccount(account);
  res.json({ success: true, posts: db.getPosts({ account_id: account.id, limit: account.display_count || 10 }) });
});

app.post('/api/accounts/reorder', (req, res) => {
  const { accountIds } = req.body;
  if (!Array.isArray(accountIds)) return res.status(400).json({ error: 'accountIds must be an array' });
  db.reorderAccounts(accountIds);
  res.json({ success: true });
});

// === Posts ===
app.get('/api/posts', (req, res) => {
  const { account_id, limit = 20, offset = 0 } = req.query;
  res.json(db.getPosts({ account_id, limit: parseInt(limit), offset: parseInt(offset) }));
});
app.put('/api/posts/:id/read', (req, res) => {
  db.updatePost(req.params.id, { is_new: false });
  res.json({ success: true });
});

// === Notifications ===
app.get('/api/notifications', (req, res) => res.json(db.getNotifications()));
app.get('/api/notifications/unread-count', (req, res) => res.json({ count: db.getUnreadNotifCount() }));
app.put('/api/notifications/read-all', (req, res) => {
  db.markAllNotificationsRead();
  db.markAllPostsRead();  // also clears NEW badges on posts
  res.json({ success: true });
});
// Toggle single notification read
app.put('/api/notifications/:id/read', (req, res) => {
  const { read } = req.body;
  db.markNotificationRead(req.params.id, read !== false);
  res.json({ success: true });
});
// Delete single notification
app.delete('/api/notifications/:id', (req, res) => {
  db.deleteNotification(req.params.id);
  res.json({ success: true });
});
// Bulk delete notifications
app.delete('/api/notifications', (req, res) => {
  const { ids } = req.body;
  if (ids && ids.length) db.deleteNotificationsBulk(ids);
  res.json({ success: true });
});
// Mark all posts is_new=false (for the dashboard "全部已读" button)
app.put('/api/posts/mark-all-read', (req, res) => {
  db.markAllPostsRead();
  res.json({ success: true });
});

// === Push ===
app.get('/api/push/vapid-key', (req, res) => res.json({ publicKey: db.getSetting('vapid_public_key') }));
app.post('/api/push/subscribe', (req, res) => {
  db.insertPushSubscription({ id: uuidv4(), subscription: JSON.stringify(req.body.subscription) });
  res.json({ success: true });
});
app.post('/api/push/unsubscribe', (req, res) => {
  db.deletePushSubscriptionByEndpoint(req.body.endpoint);
  res.json({ success: true });
});

// === Settings ===
app.get('/api/settings', (req, res) => {
  const s = { ...db.getAllSettings() };
  if (s.smtp_pass) s.smtp_pass = '***';
  if (s.vapid_private_key) s.vapid_private_key = '***';
  // 钉钉敏感字段脱敏
  if (s.dingtalk_webhook_secret) s.dingtalk_webhook_secret = '***';
  if (s.dingtalk_app_secret)     s.dingtalk_app_secret     = '***';
  // Parse boolean settings stored as strings
  s.auto_analyze_enabled = s.auto_analyze_enabled === 'true';
  s.auto_ppt_enabled     = s.auto_ppt_enabled     === 'true';
  res.json(s);
});
app.put('/api/settings', (req, res) => {
  const allowed = [
    'check_interval','default_display_count','youtube_api_key',
    'smtp_host','smtp_port','smtp_user','smtp_pass','notify_email',
    'telegram_bot_token','telegram_chat_id','discord_webhook_url','proxy_url',
    // 钉钉通知 — A: 群机器人
    'dingtalk_webhook_url','dingtalk_webhook_secret',
    // 钉钉通知 — B: 应用工作通知
    'dingtalk_app_key','dingtalk_app_secret','dingtalk_agent_id','dingtalk_user_ids',
    // AI settings
    'ai_provider','ai_system_prompt','ai_auto_notify',
    'doubao_api_key','doubao_model','doubao_visual_model',
    'zhipu_api_key','zhipu_model',
    'gemini_api_key','gemini_model',
    'claude_api_key','claude_model',
    'openai_api_key','openai_model','openai_base_url',
    // Auto-analyze settings
    'auto_analyze_enabled','auto_ppt_enabled','auto_analyze_mode',
  ];
  for (const key of allowed) {
    if (req.body[key] !== undefined) {
      // booleans stored as string 'true'/'false'
      db.setSetting(key, String(req.body[key]));
    }
  }
  if (req.body.check_interval) startScheduler();
  res.json({ success: true });
});

// ── Auto-jobs status (running scheduler PPT jobs) ─────────────────────────────
app.get('/api/ai/auto-jobs', (req, res) => {
  const { getRunningAutoJobs } = require('./scheduler');
  res.json(getRunningAutoJobs ? getRunningAutoJobs() : []);
});

// === AI Analysis ===
// 单条或多条动态分析
app.post('/api/ai/analyze', async (req, res) => {
  // 给响应设置 650s 超时（比 axios 的 600s 多一点余量）
  res.setTimeout(650000, () => {
    if (!res.headersSent) {
      res.status(504).json({ success: false, error: 'AI分析超时（服务器等待超过650秒），请减少选择的动态数量后重试。' });
    }
  });
  try {
    const { post_ids, account_id, mode, custom_prompt, provider } = req.body;

    let posts = [];

    if (post_ids && Array.isArray(post_ids) && post_ids.length > 0) {
      // 按指定ID列表获取
      for (const pid of post_ids) {
        const p = db.getPost(pid);
        if (p) {
          const acc = db.getAccount(p.account_id);
          posts.push({ ...p, account_name: acc?.name || '' });
        }
      }
    } else if (account_id) {
      // 获取某账号最近N条
      const limit = req.body.limit || 5;
      posts = db.getPosts({ account_id, limit: parseInt(limit) });
    } else {
      return res.status(400).json({ success: false, error: '请提供 post_ids 或 account_id' });
    }

    if (!posts.length) return res.status(404).json({ success: false, error: '未找到指定的动态内容' });

    // 确定分析模式
    let analyzeMode = mode;
    if (!analyzeMode) {
      if (posts.length === 1) analyzeMode = 'single';
      else {
        const accountIds = [...new Set(posts.map(p => p.account_id))];
        analyzeMode = accountIds.length > 1 ? 'cross' : 'multi';
      }
    }

    const result = await analyzeWithAI(posts, analyzeMode, custom_prompt || '', provider || null);

    // 如果分析成功且开启了自动通知，发送通知
    if (result.success && db.getSetting('ai_auto_notify') === 'true') {
      const notifMsg = formatAINotification(posts, analyzeMode, result.result, result.model);
      sendAIAnalysisNotification(notifMsg).catch(console.error);
    }

    // 保存分析记录到历史
    if (result.success) {
      const { v4: uuidAI } = require('uuid');
      const accNames = [...new Set(posts.map(p => p.account_name || '').filter(Boolean))];
      db.insertAIHistory({
        id: uuidAI(),
        mode: analyzeMode,
        provider: result.provider || '',
        model: result.model || '',
        account_names: accNames,
        post_count: posts.length,
        result: result.result,
        custom_prompt: custom_prompt || '',
      });
    }

    res.json(result);
  } catch (e) {
    console.error('AI analyze error:', e);
    res.status(500).json({ success: false, error: e.message });
  }
});

// 获取AI设置
app.get('/api/ai/settings', (req, res) => {
  const s = getAISettings();
  // 脱敏
  const masked = { ...s };
  ['doubao_api_key','zhipu_api_key','gemini_api_key','claude_api_key','openai_api_key'].forEach(k => {
    if (masked[k]) masked[k] = masked[k].slice(0, 6) + '****';
  });
  res.json(masked);
});

// 测试AI连通性
app.post('/api/ai/test', async (req, res) => {
  const { provider } = req.body;
  const testPosts = [{
    platform: 'youtube',
    account_name: '测试账号',
    title: 'AI连通性测试',
    content: '这是一条用于测试AI连通性的内容，请回复「连接成功」四个字即可。',
    published_at: new Date().toISOString(),
    url: 'https://example.com'
  }];
  // 测试只用 15s 超时，避免等待太久
  const result = await analyzeWithAI(testPosts, 'single', '请只回复「连接成功」四个字', provider, { timeout: 15000 });
  res.json(result);
});

// ═══════════════════════════════════════════════════════════════════════
// PPT Generation – 4-Step Pipeline (Doubao + Seedream + python-pptx)
// ═══════════════════════════════════════════════════════════════════════
const { spawn } = require('child_process');

const PPT_DIR    = path.join(__dirname, 'data', 'ppt');
const PPT_STATUS = path.join(__dirname, 'data', 'ppt', 'status');
if (!fs.existsSync(PPT_DIR))    fs.mkdirSync(PPT_DIR,    { recursive: true });
if (!fs.existsSync(PPT_STATUS)) fs.mkdirSync(PPT_STATUS, { recursive: true });

app.use('/ppt', express.static(PPT_DIR));

// ── Start async PPT job ─────────────────────────────────────────────────────
app.post('/api/ai/generate-ppt', (req, res) => {
  const { analysis_text, title, subtitle, date, enable_images, mode, account_names } = req.body;
  if (!analysis_text) return res.status(400).json({ success: false, error: '缺少分析内容' });

  const settings   = db.getAllSettings();
  const apiKey     = settings.doubao_api_key || '';
  const proxyUrl   = settings.proxy_url      || '';
  const textModel  = settings.doubao_model   || 'doubao-seed-2-0-pro-260215';
  const jobId      = `ppt-${Date.now()}`;

  // Build smart title: 模式·账号1、账号2
  const modeLabel = { single:'单条分析', multi:'多条分析', cross:'跨账号分析' };
  const accNames  = Array.isArray(account_names) ? account_names : [];
  const smartTitle = title || (accNames.length
    ? `${modeLabel[mode]||'综合分析'}·${accNames.join('、')}`
    : '社媒AI竞对分析报告');
  const filename   = `${jobId}.pptx`;
  const outPath    = path.join(PPT_DIR, filename);
  const statusPath = path.join(PPT_STATUS, `${jobId}.json`);
  const jobPath    = path.join(PPT_STATUS, `${jobId}-job.json`);

  // Write initial status
  fs.writeFileSync(statusPath, JSON.stringify({
    status: 'running', step: 0, message: '⏳ 任务已提交，等待启动...', progress: 2,
    url: null, error: null, updated: Date.now() / 1000
  }));

  // Write job file for Python pipeline
  const job = {
    job_id:        jobId,
    status_path:   statusPath,
    output_path:   outPath,
    api_key:       apiKey,
    proxy_url:     proxyUrl,
    text_model:    textModel,
    visual_model:  settings.doubao_visual_model || 'doubao-seedream-5-0-260128',
    analysis_text,
    title:         smartTitle,
    subtitle:      subtitle || '',
    date:          date || new Date().toLocaleDateString('zh-CN'),
    enable_images: (enable_images !== false) && !!apiKey,
  };
  fs.writeFileSync(jobPath, JSON.stringify(job, null, 2), 'utf-8');

  // Pre-insert PPT history record (will be updated on completion)
  const { v4: uuidPPT } = require('uuid');
  const pptHistId = uuidPPT();
  db.insertPPTHistory({
    id:           pptHistId,
    job_id:       jobId,
    title:        smartTitle,
    subtitle:     subtitle || '',
    model:        textModel,
    mode:         mode || 'cross',
    account_names: accNames,
    status:       'running',
    filename:     filename,
    url:          null,
    slide_count:  0,
    read:         false,
  });

  // ── 检测 Python 命令（Windows 用 python，Linux/Mac 用 python3）──
  function spawnPython(args, opts) {
    // 依次尝试：python3 → python → py（Windows Store stub）
    const candidates = process.platform === 'win32'
      ? ['python', 'python3', 'py']
      : ['python3', 'python'];

    function tryNext(i) {
      const cmd = candidates[i];
      if (!cmd) {
        // 全部候选均失败 → 写入错误状态
        const msg = '找不到 Python 解释器。请安装 Python 3.8+ 并确保已加入 PATH。\n' +
          '下载地址：https://www.python.org/downloads/\n' +
          '安装时务必勾选「Add Python to PATH」';
        fs.writeFileSync(statusPath, JSON.stringify({
          status: 'error', step: 0, message: msg, progress: 0,
          error: msg, url: null, updated: Date.now() / 1000
        }));
        return;
      }

      const child = spawn(cmd, args, { ...opts, shell: false });
      child.stderr.on('data', d => process.stderr.write(`[PPT][${jobId}] ${d}`));
      child.stdout.on('data', d => process.stdout.write(`[PPT][${jobId}] ${d}`));
      child.on('error', err => {
        // ENOENT = command not found → try next candidate
        if (err.code === 'ENOENT' || (err.message && err.message.includes('ENOENT'))) {
          console.log(`[PPT] ${cmd} 未找到，尝试下一个...`);
          tryNext(i + 1);
        } else {
          const msg = `启动Python失败: ${err.message}`;
          fs.writeFileSync(statusPath, JSON.stringify({
            status: 'error', step: 0, message: msg, progress: 0,
            error: msg, url: null, updated: Date.now() / 1000
          }));
        }
      });
      child.on('close', code => {
        if (code === 9009) {
          // Windows: command not found
          console.log(`[PPT] ${cmd} 返回9009，尝试下一个...`);
          tryNext(i + 1);
          return;
        }
        if (code !== 0) {
          try {
            const curStatus = JSON.parse(fs.readFileSync(statusPath, 'utf-8') || '{}');
            if (curStatus.status !== 'done') {
              // Check if it's a missing module error by reading stderr
              const errorMsg = code === 1
                ? `Python进程退出: code ${code}（可能缺少依赖，请运行: pip install python-pptx pillow）`
                : `Python进程退出: code ${code}`;
              fs.writeFileSync(statusPath, JSON.stringify({
                ...curStatus, status: 'error',
                message: errorMsg, progress: 0
              }));
            }
          } catch (e) { /* ignore */ }
        }
      });
    }

    tryNext(0);
  }

  // Spawn pipeline asynchronously
  spawnPython([
    path.join(__dirname, 'ppt_pipeline.py'),
    jobPath
  ], { detached: false });

  // Return job ID immediately for polling
  res.json({ success: true, job_id: jobId, ppt_hist_id: pptHistId });
});

// ── Poll job status + update PPT history on done ──────────────────────────
app.get('/api/ai/ppt-status/:jobId', (req, res) => {
  const { jobId } = req.params;
  const statusPath = path.join(PPT_STATUS, `${jobId}.json`);
  if (!fs.existsSync(statusPath))
    return res.status(404).json({ status: 'not_found', message: '任务不存在' });
  try {
    const data = JSON.parse(fs.readFileSync(statusPath, 'utf-8'));
    // Sync PPT history on terminal states
    if (data.status === 'done' || data.status === 'error') {
      const hist = db.getPPTHistory(500).find(h => h.job_id === jobId);
      if (hist && hist.status === 'running') {
        const slideMatch = (data.message || '').match(/(\d+)页/);
        const slideCount = slideMatch ? parseInt(slideMatch[1]) : 0;
        db.updatePPTHistory(hist.id, {
          status:      data.status,
          url:         data.url || null,
          slide_count: slideCount,
          error:       data.error || null,
          finished_at: new Date().toISOString(),
        });

        // ── PPT 完成后发送钉钉通知 ──────────────────────────────────────────
        if (data.status === 'done' && db.getSetting('ai_auto_notify') === 'true') {
          const settings  = db.getAllSettings();
          const pptTitle  = hist.title || 'AI分析报告';
          const modelName = hist.model || '豆包';
          // 构建下载链接（需要知道服务地址）
          const serverPort  = process.env.PORT || 3000;
          const downloadUrl = data.url ? `http://localhost:${serverPort}${data.url}` : '';

          // 群机器人通知
          const webhookUrl = settings.dingtalk_webhook_url;
          const webhookSecret = settings.dingtalk_webhook_secret;
          if (webhookUrl) {
            const ts = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
            const mdText = [
              `## 📊 PPT 报告生成完成`,
              ``,
              `**报告标题：** ${pptTitle}`,
              `**幻灯片数：** ${slideCount} 页`,
              `**分析模型：** ${modelName}`,
              `**完成时间：** ${ts}`,
              ``,
              `> 社媒竞对监控 · AI智能分析报告 已就绪，请登录系统下载`,
            ].join('\n');
            sendDingtalkRobotNotification('📊 PPT报告生成完成', mdText)
              .then(() => console.log(`[PPT] ✅ 钉钉群机器人通知已发送`))
              .catch(e => console.error(`[PPT] ❌ 钉钉通知失败:`, e.message));
          }

          // 工作通知
          const appKey = settings.dingtalk_app_key;
          const appSecret = settings.dingtalk_app_secret;
          const agentId = settings.dingtalk_agent_id;
          const userIds = settings.dingtalk_user_ids;
          if (appKey && appSecret && agentId && userIds) {
            const ts = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
            const mdText = [
              `## 📊 PPT 报告生成完成`,
              ``,
              `**报告标题：** ${pptTitle}`,
              `**幻灯片数：** ${slideCount} 页`,
              `**分析模型：** ${modelName}`,
              `**完成时间：** ${ts}`,
              ``,
              `> 请登录社媒竞对监控系统查看并下载报告`,
            ].join('\n');
            sendDingtalkWorkNotification('📊 PPT报告生成完成', mdText)
              .then(() => console.log(`[PPT] ✅ 钉钉工作通知已发送`))
              .catch(e => console.error(`[PPT] ❌ 钉钉工作通知失败:`, e.message));
          }
        }
      }
    }
    res.json(data);
  } catch (e) {
    res.json({ status: 'running', message: '读取状态中...', progress: 5 });
  }
});

// ── PPT History routes ──────────────────────────────────────────────────────
app.get('/api/ai/ppt-history', (req, res) => {
  res.json(db.getPPTHistory());
});
app.post('/api/ai/ppt-history/mark-read', (req, res) => {
  const { ids } = req.body;
  const all = db.getPPTHistory(500);
  const toMark = ids ? all.filter(h => ids.includes(h.id)) : all;
  toMark.forEach(h => db.updatePPTHistory(h.id, { read: true }));
  res.json({ success: true });
});
// ── PPT Slide Preview JSON ─────────────────────────────────────────────────
app.get('/api/ai/ppt-preview/:jobId', (req, res) => {
  const previewPath = path.join(PPT_STATUS, `${req.params.jobId}-slides.json`);
  if (!fs.existsSync(previewPath))
    return res.status(404).json({ error: '预览数据不存在' });
  try {
    res.json(JSON.parse(fs.readFileSync(previewPath, 'utf-8')));
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

// ── PPT 完整资产包下载（JSON结构 + 提示词 + 配图 + PPTX 打包为 ZIP）─────────
app.get('/api/ai/ppt-bundle/:jobId', async (req, res) => {
  const { jobId } = req.params;
  const pptxPath    = path.join(PPT_DIR, `${jobId}.pptx`);
  const previewPath = path.join(PPT_STATUS, `${jobId}-slides.json`);
  const imgDir      = path.join(PPT_DIR,    `${jobId}_imgs`);

  if (!fs.existsSync(pptxPath) && !fs.existsSync(previewPath)) {
    return res.status(404).json({ error: '找不到该任务的生成资产' });
  }

  try {
    // Lazy-require JSZip — bundled via package.json
    const JSZip = require('jszip');
    const zip = new JSZip();

    // 1. Step1 JSON 结构化数据
    if (fs.existsSync(previewPath)) {
      const preview = JSON.parse(fs.readFileSync(previewPath, 'utf-8'));
      // Strip base64 images from the JSON (they're already included as separate files)
      const slidesClean = (preview.slides || []).map(s => {
        const { img_b64, ...rest } = s;
        return rest;
      });
      // Write clean structure JSON
      const structureData = {
        slide_count: preview.slide_count,
        generated_at: new Date().toISOString(),
        slides: slidesClean,
      };
      zip.file('step1_structure.json', JSON.stringify(structureData, null, 2));

      // Also extract Step2a image prompts as a readable text file
      const promptLines = (preview.slides || [])
        .map((s, i) => s.image_prompt
          ? `[幻灯片 ${i+1}] 类型=${s.type} 标题=${s.heading||s.title||''}
提示词: ${s.image_prompt}
`
          : null)
        .filter(Boolean);
      if (promptLines.length) {
        zip.file('step2a_image_prompts.txt', promptLines.join('\n---\n\n'));
      }
    }

    // 2. Step2b 配图图片文件
    if (fs.existsSync(imgDir)) {
      const imgFiles = fs.readdirSync(imgDir).filter(f => /\.(jpg|jpeg|png|webp)$/i.test(f));
      for (const fname of imgFiles) {
        const imgPath = path.join(imgDir, fname);
        zip.folder('step2b_images').file(fname, fs.readFileSync(imgPath));
      }
    }

    // 3. 最终 PPTX 文件
    if (fs.existsSync(pptxPath)) {
      zip.file(`${jobId}.pptx`, fs.readFileSync(pptxPath));
    }

    const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="ppt-assets-${jobId}.zip"`);
    res.send(zipBuffer);
  } catch (e) {
    console.error('[PPT Bundle]', e);
    res.status(500).json({ error: e.message });
  }
});

app.delete('/api/ai/ppt-history/:id', (req, res) => {
  const hist = db.getPPTHistory(500).find(h => h.id === req.params.id);
  // Also delete physical file if exists
  if (hist && hist.filename) {
    const fp = path.join(PPT_DIR, hist.filename);
    if (fs.existsSync(fp)) try { fs.unlinkSync(fp); } catch(e) {}
  }
  db.deletePPTHistory(req.params.id);
  res.json({ success: true });
});
app.delete('/api/ai/ppt-history', (req, res) => {
  const { ids } = req.body;
  const records = ids ? db.getPPTHistory(500).filter(h => ids.includes(h.id)) : db.getPPTHistory(500);
  records.forEach(hist => {
    if (hist.filename) {
      const fp = path.join(PPT_DIR, hist.filename);
      if (fs.existsSync(fp)) try { fs.unlinkSync(fp); } catch(e) {}
    }
  });
  if (ids && ids.length) db.deletePPTHistoryBulk(ids);
  else db.clearPPTHistory();
  res.json({ success: true });
});

// AI History routes
app.get('/api/ai/history', (req, res) => {
  res.json(db.getAIHistory());
});
app.delete('/api/ai/history/:id', (req, res) => {
  db.deleteAIHistory(req.params.id);
  res.json({ success: true });
});
app.delete('/api/ai/history', (req, res) => {
  const { ids } = req.body;
  if (ids && ids.length) db.deleteAIHistoryBulk(ids);
  else db.clearAIHistory();
  res.json({ success: true });
});

// 手动发送AI分析结果通知
app.post('/api/ai/notify', async (req, res) => {
  const { content, channels } = req.body;
  if (!content) return res.status(400).json({ success: false, error: '缺少通知内容' });
  try {
    const results = await sendAIAnalysisNotification(content, channels);
    res.json({ success: true, results });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// === 格式化AI通知内容 ===
function formatAINotification(posts, mode, analysis, model) {
  const accountNames = [...new Set(posts.map(p => p.account_name || '未知'))].join('、');
  const platform = posts[0]?.platform === 'youtube' ? 'YouTube' : 'LinkedIn';
  let title = '';
  if (mode === 'single') title = `📊 AI单条分析 · ${accountNames}`;
  else if (mode === 'multi') title = `📊 AI多条分析 · ${accountNames}`;
  else title = `📊 AI跨账号分析 · ${accountNames}`;
  return `${title}\n模型：${model}\n\n${analysis}`;
}

// === 发送AI分析通知到各渠道 ===
async function sendAIAnalysisNotification(content, channels) {
  const results = {};
  const enableChannels = channels || ['telegram', 'discord', 'email', 'push', 'dingtalk_robot', 'dingtalk_work'];
  const notifTitle = '🤖 AI内容分析报告';

  if (enableChannels.includes('telegram')) {
    const tgText = `🤖 <b>AI内容分析报告</b>\n\n${content.replace(/\*\*(.*?)\*\*/g, '<b>$1</b>')}`;
    results.telegram = await sendTelegramNotification(tgText.slice(0, 4000));
  }

  if (enableChannels.includes('discord')) {
    const embed = [{
      title: notifTitle,
      description: content.slice(0, 4000),
      color: 7664886,
      timestamp: new Date().toISOString(),
      footer: { text: '社媒竞对监控 · AI分析' }
    }];
    results.discord = await sendDiscordNotification('', embed);
  }

  if (enableChannels.includes('email')) {
    const html = `<div style="font-family:sans-serif;max-width:700px;margin:0 auto;padding:20px;">
      <h2 style="color:#7c3aed;">🤖 AI内容分析报告</h2>
      <div style="background:#f5f5f5;padding:16px;border-radius:8px;white-space:pre-wrap;line-height:1.8;font-size:0.9rem;">${content.replace(/\n/g, '<br>').replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')}</div>
      <p style="color:#999;font-size:0.8rem;margin-top:16px;">由社媒竞对监控工具自动生成</p>
    </div>`;
    results.email = await sendEmailNotification('[社媒监控] AI内容分析报告', html);
  }

  if (enableChannels.includes('push')) {
    await sendPushNotification('🤖 AI内容分析完成', content.slice(0, 100) + '...', '/');
    results.push = { success: true };
  }

  // ── 钉钉群机器人 ──────────────────────────────────────────────────────────
  if (enableChannels.includes('dingtalk_robot')) {
    results.dingtalk_robot = await sendDingtalkRobotNotification(notifTitle, content);
  }

  // ── 钉钉应用工作通知 ──────────────────────────────────────────────────────
  if (enableChannels.includes('dingtalk_work')) {
    results.dingtalk_work = await sendDingtalkWorkNotification(notifTitle, content);
  }

  return results;
}

// === 钉钉群机器人连通性测试 ===
app.post('/api/test/dingtalk-robot', async (req, res) => {
  try {
    const result = await sendDingtalkRobotNotification(
      '✅ 钉钉群机器人连接测试',
      '这是一条来自**社媒竞对监控工具**的测试消息。\n\n如果您看到此消息，说明钉钉群机器人配置成功！'
    );
    res.json(result);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// === 钉钉工作通知连通性测试 ===
app.post('/api/test/dingtalk-work', async (req, res) => {
  try {
    const result = await sendDingtalkWorkNotification(
      '✅ 钉钉工作通知连接测试',
      '这是一条来自**社媒竞对监控工具**的工作通知测试消息。\n\n如果您在"工作通知"中看到此消息，说明钉钉应用工作通知配置成功！'
    );
    res.json(result);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// === Test RSS URL ===
app.post('/api/test/rss', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.json({ success: false, error: '未提供 RSS 链接' });
  try {
    const Parser = require('rss-parser');
    const { getRssRequestOptions } = require('./proxy');
    const parser = new Parser({ timeout: 12000, requestOptions: getRssRequestOptions() });
    const feed = await parser.parseURL(url);
    const count = (feed.items || []).length;
    const latest = feed.items?.[0]?.title || '(无标题)';
    res.json({ success: true, count, latest: latest.slice(0, 60), feedTitle: feed.title || '' });
  } catch(e) {
    res.json({ success: false, error: e.message });
  }
});

// === Test proxy ===
app.post('/api/test/proxy', async (req, res) => {
  const { proxy_url } = req.body;
  const url = proxy_url || db.getSetting('proxy_url') || '';
  if (!url) return res.json({ success: false, error: '未填写代理地址' });
  try {
    const { HttpsProxyAgent } = require('https-proxy-agent');
    const axios = require('axios');
    const agent = new HttpsProxyAgent(url);
    const r = await axios.get('https://www.google.com', {
      httpsAgent: agent, proxy: false, timeout: 10000,
      headers: { 'User-Agent': 'Mozilla/5.0' },
      validateStatus: () => true,
    });
    if (r.status < 500) {
      res.json({ success: true, message: `代理连接成功！（HTTP ${r.status}）` });
    } else {
      res.json({ success: false, error: `代理响应异常，状态码 ${r.status}` });
    }
  } catch(e) {
    res.json({ success: false, error: '代理连接失败: ' + e.message });
  }
});

// === Test YouTube RSS directly ===
app.post('/api/test/youtube-rss', async (req, res) => {
  const { channel_id } = req.body;
  const testId = channel_id || 'UCbmxZRQk-X0p-TOxd6PEYJA'; // default: Li Ziqi
  const { getProxyUrl } = require('./fetchers/youtube');
  const axios = require('axios');
  const proxyUrl = getProxyUrl();
  const rssUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${testId}`;
  const results = [];

  // Try 1: HttpsProxyAgent
  if (proxyUrl) {
    try {
      const { HttpsProxyAgent } = require('https-proxy-agent');
      const agent = new HttpsProxyAgent(proxyUrl);
      const r = await axios.get(rssUrl, {
        timeout: 12000, responseType: 'text', transformResponse: [d => d],
        httpsAgent: agent, proxy: false,
        headers: { 'User-Agent': 'Mozilla/5.0' }
      });
      const xml = (r.data || '').trim();
      results.push({ method: `代理Agent(${proxyUrl})`, status: r.status, isXml: xml.startsWith('<'), preview: xml.slice(0, 80) });
    } catch(e) {
      results.push({ method: `代理Agent(${proxyUrl})`, error: `${e.code || ''} ${e.message}` });
    }
  }

  // Try 2: Direct
  try {
    const r = await axios.get(rssUrl, {
      timeout: 10000, responseType: 'text', transformResponse: [d => d],
      proxy: false,
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    const xml = (r.data || '').trim();
    results.push({ method: '直连(无代理)', status: r.status, isXml: xml.startsWith('<'), preview: xml.slice(0, 80) });
  } catch(e) {
    results.push({ method: '直连(无代理)', error: `${e.code || ''} ${e.message}` });
  }

  const success = results.some(r => r.isXml);
  const proxyConfigured = !!proxyUrl;
  let advice = '';
  if (!success && !proxyConfigured) {
    advice = 'Node.js 不会自动使用 Clash 系统代理。请在「设置 → 网络代理」填入代理地址，例如：http://127.0.0.1:7890（Clash 默认端口）。';
  } else if (!success && proxyConfigured) {
    advice = `代理(${proxyUrl})无法访问 YouTube RSS。请确认：1) Clash 正在运行 2) 端口号正确 3) 允许局域网连接已开启。`;
  }
  res.json({ success, results, proxyConfigured, proxyUrl, rssUrl, advice });
});

// === Test YouTube API Key ===
app.post('/api/test/youtube', async (req, res) => {
  const { api_key } = req.body;
  const key = api_key || db.getSetting('youtube_api_key') || '';
  if (!key) return res.json({ success: false, error: '未提供 API Key' });
  try {
    const axios = require('axios');
    const r = await axios.get('https://www.googleapis.com/youtube/v3/channels', {
      params: { part: 'id,snippet', forHandle: 'YouTube', key },
      timeout: 8000
    });
    if (r.data.items) {
      res.json({ success: true, message: 'API Key 有效！频道解析正常。' });
    } else {
      res.json({ success: false, error: 'API 返回数据异常: ' + JSON.stringify(r.data) });
    }
  } catch(e) {
    const msg = e.response?.data?.error?.message || e.message;
    res.json({ success: false, error: 'API Key 无效或超配额: ' + msg });
  }
});

// === Test notifications ===
app.post('/api/test/telegram', async (req, res) => {
  const result = await sendTelegramNotification('✅ <b>社媒监控</b> - Telegram通知测试成功！');
  res.json(result);
});
app.post('/api/test/discord', async (req, res) => {
  const result = await sendDiscordNotification('✅ 社媒监控 - Discord通知测试成功！', [{
    title: '通知测试', description: '如果你看到此消息，Discord通知配置正确。', color: 7664886
  }]);
  res.json(result);
});

// === Stats ===
app.get('/api/stats', (req, res) => res.json(db.getStats()));
app.post('/api/check-all', (req, res) => {
  res.json({ success: true });
  runAllChecks().catch(console.error);
});

app.listen(PORT, () => {
  const url = `http://localhost:${PORT}`;
  console.log('\n🚀 社媒监控工具已启动');
  console.log(`📡 访问地址: ${url}`);
  console.log('   正在自动打开浏览器...\n');
  initVapidKeys();
  startScheduler();
  // 自动打开浏览器
  setTimeout(() => {
    const { exec } = require('child_process');
    const platform = process.platform;
    let cmd;
    if (platform === 'win32') {
      cmd = `start "" "${url}"`;
    } else if (platform === 'darwin') {
      cmd = `open "${url}"`;
    } else {
      // Linux: try multiple openers
      cmd = `xdg-open "${url}" 2>/dev/null || sensible-browser "${url}" 2>/dev/null || true`;
    }
    exec(cmd, (err) => {
      if (err) console.log(`   (自动打开失败，请手动访问 ${url})`);
    });
  }, 800); // 稍等服务完全就绪
});
