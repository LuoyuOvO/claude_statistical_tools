/**
 * Express API 服务 — Claude & Cursor 统计分析工具
 *
 * 端口 3456，提供 REST API + 静态文件服务。
 * 启动时自动扫描数据，支持 POST /api/refresh 热刷新。
 *
 * @author Luoyu
 * @date 2026-06-06
 */

const express = require('express');
const path = require('path');

const { parseAllClaudeSessions } = require('./parsers/claude-parser');
const { parseAllCursorSessions } = require('./parsers/cursor-parser');
const { scanEnvironment } = require('./scanner');
const { matchAllRules, aggregateRuleStats } = require('./rule-matcher');
const { aggregate } = require('./aggregator');

const app = express();
const PORT = process.env.PORT || 3456;

// ---- 缓存数据 ----
let cachedData = null;

/**
 * 扫描并聚合所有数据
 * @returns {object} 聚合后的完整数据
 */
function refreshData() {
  console.log('[Scanner] 正在扫描 Claude 会话...');
  const claudeSessions = parseAllClaudeSessions();
  console.log(`[Scanner] Claude 会话: ${claudeSessions.length} 个`);

  console.log('[Scanner] 正在扫描 Cursor 会话...');
  const cursorSessions = parseAllCursorSessions();
  console.log(`[Scanner] Cursor 会话: ${cursorSessions.length} 个`);

  console.log('[Scanner] 正在扫描环境...');
  const env = scanEnvironment();
  console.log(`[Scanner] Claude Skills: ${env.claudeSkills.length}, Cursor Skills: ${env.cursorSkills.length}`);
  console.log(`[Scanner] Claude Rules: ${env.claudeRules.length}, Cursor Rules: ${env.cursorRules.length}`);
  console.log(`[Scanner] Claude MCPs: ${env.claudeMcps.length}, Cursor MCPs: ${env.cursorMcps.length}`);

  console.log('[Scanner] 正在匹配 Rules...');
  const allRules = [...env.claudeRules, ...env.cursorRules];
  const allSessions = [...claudeSessions, ...cursorSessions];
  const ruleMatches = matchAllRules(allSessions, allRules);

  console.log('[Scanner] 正在聚合数据...');
  const data = aggregate(claudeSessions, cursorSessions, env, ruleMatches);

  // 保存原始会话数据供 API 查询
  data._raw = {
    claudeSessions,
    cursorSessions,
    env,
    ruleMatches,
  };

  console.log(`[Scanner] 完成！总调用: ${data.overview.totalToolCalls}, 总会话: ${data.overview.totalSessions}`);
  return data;
}

// ---- API 路由 ----

// 概览
app.get('/api/overview', (req, res) => {
  if (!cachedData) return res.status(503).json({ error: '数据加载中' });
  res.json(cachedData.overview);
});

// 会话列表（支持分页和过滤）
app.get('/api/sessions', (req, res) => {
  if (!cachedData) return res.status(503).json({ error: '数据加载中' });

  let list = cachedData.sessionList;

  // 过滤 source
  if (req.query.source) {
    list = list.filter(s => s.source === req.query.source);
  }

  // 过滤 project
  if (req.query.project) {
    const q = req.query.project.toLowerCase();
    list = list.filter(s => s.project.toLowerCase().includes(q));
  }

  // 分页
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 20;
  const start = (page - 1) * limit;
  const paged = list.slice(start, start + limit);

  res.json({
    total: list.length,
    page,
    limit,
    data: paged,
  });
});

// 单个会话详情
app.get('/api/sessions/:id', (req, res) => {
  if (!cachedData) return res.status(503).json({ error: '数据加载中' });

  const sid = req.params.id;
  const raw = cachedData._raw;

  // 在 Claude 和 Cursor 会话中查找
  const session = [...raw.claudeSessions, ...raw.cursorSessions]
    .find(s => s.meta.sessionId === sid || s.filePath.endsWith(sid + '.jsonl') || s.filePath.includes(sid));

  if (!session) {
    return res.status(404).json({ error: '会话未找到' });
  }

  // 获取 rule 匹配结果
  const ruleMatchKey = session.meta.sessionId || session.filePath;
  const rules = raw.ruleMatches.get(ruleMatchKey) || [];

  res.json({
    source: session.source,
    meta: session.meta,
    toolCalls: session.toolCalls.filter(tc => tc.type !== 'builtin'),
    loadedSkills: session.loadedSkills,
    matchedRules: rules,
    assistantTexts: session.assistantTexts,
  });
});

// Skill 统计
app.get('/api/stats/skills', (req, res) => {
  if (!cachedData) return res.status(503).json({ error: '数据加载中' });
  const top = parseInt(req.query.top) || 10;
  const stats = cachedData.skillStats;
  res.json({
    top: stats.ranked.slice(0, top),
    neverUsed: stats.neverUsed,
    totalAvailable: stats.totalAvailable,
  });
});

// MCP 统计
app.get('/api/stats/mcps', (req, res) => {
  if (!cachedData) return res.status(503).json({ error: '数据加载中' });
  const top = parseInt(req.query.top) || 10;
  const stats = cachedData.mcpStats;
  res.json({
    top: stats.ranked.slice(0, top),
    neverUsed: stats.neverUsed,
    totalAvailable: stats.totalAvailable,
  });
});

// Rule 统计
app.get('/api/stats/rules', (req, res) => {
  if (!cachedData) return res.status(503).json({ error: '数据加载中' });
  const top = parseInt(req.query.top) || 10;
  const stats = cachedData.ruleStats;
  res.json({
    top: stats.ranked.slice(0, top),
    neverUsed: stats.neverUsed,
    totalAvailable: stats.totalAvailable,
  });
});

// 时间线
app.get('/api/stats/timeline', (req, res) => {
  if (!cachedData) return res.status(503).json({ error: '数据加载中' });
  res.json(cachedData.timeline);
});

// 项目统计
app.get('/api/stats/projects', (req, res) => {
  if (!cachedData) return res.status(503).json({ error: '数据加载中' });
  res.json(cachedData.projectStats);
});

// 刷新数据
app.post('/api/refresh', (req, res) => {
  try {
    cachedData = refreshData();
    res.json({ success: true, message: '数据已刷新' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- 静态文件服务 ----
app.use(express.static(path.join(__dirname, '..', 'web')));

// SPA fallback（Express 5 需要使用正则路由）
app.get('/{*splat}', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'web', 'index.html'));
});

// ---- 启动服务 ----
cachedData = refreshData();

app.listen(PORT, () => {
  console.log(`\n✅ 服务已启动: http://localhost:${PORT}`);
  console.log(`   API: http://localhost:${PORT}/api/overview`);
  console.log(`   刷新: POST http://localhost:${PORT}/api/refresh\n`);
});
