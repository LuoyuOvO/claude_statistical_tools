/**
 * 数据聚合器 — 合并、统计、生成排行榜
 *
 * 合并 Claude + Cursor 解析结果，关联 rule 匹配，
 * 生成 Top 10 排行、未使用列表、时间线等统计数据。
 *
 * @author Luoyu
 * @date 2026-06-06
 */

/**
 * 合并所有会话数据并生成统计
 *
 * @param {Array<object>} claudeSessions - Claude 解析结果
 * @param {Array<object>} cursorSessions - Cursor 解析结果
 * @param {object} env - scanEnvironment() 的结果
 * @param {Map} ruleMatches - matchAllRules() 的结果
 * @returns {object} 完整统计数据
 */
function aggregate(claudeSessions, cursorSessions, env, ruleMatches) {
  const allSessions = [...claudeSessions, ...cursorSessions];

  // 所有 tool 调用展平（过滤掉 builtin 基础命令，只保留 skill/mcp）
  const allToolCalls = [];
  for (const s of allSessions) {
    for (const tc of s.toolCalls) {
      if (tc.type === 'builtin') continue; // 屏蔽 Bash, Read, Edit, Write 等
      allToolCalls.push({
        ...tc,
        sessionId: s.meta.sessionId,
        source: s.source,
        project: s.meta.project,
        cwd: s.meta.cwd,
      });
    }
  }

  return {
    // 概览数据
    overview: buildOverview(allSessions, allToolCalls),

    // Skill 统计
    skillStats: buildSkillStats(allToolCalls, env),

    // MCP 统计
    mcpStats: buildMcpStats(allToolCalls, env),

    // Rule 统计
    ruleStats: buildRuleStats(ruleMatches, env),

    // 按天时间线
    timeline: buildTimeline(allToolCalls),

    // 按项目统计
    projectStats: buildProjectStats(allSessions, allToolCalls),

    // 会话列表（概要）
    sessionList: buildSessionList(allSessions, ruleMatches),
  };
}

/**
 * 构建概览数据
 */
function buildOverview(sessions, toolCalls) {
  const claudeCount = sessions.filter(s => s.source === 'claude').length;
  const cursorCount = sessions.filter(s => s.source === 'cursor').length;

  // 按类别统计
  const byType = { builtin: 0, skill: 0, mcp: 0 };
  for (const tc of toolCalls) {
    byType[tc.type] = (byType[tc.type] || 0) + 1;
  }

  // 日期范围
  let minDate = null;
  let maxDate = null;
  for (const s of sessions) {
    if (s.meta.startTime) {
      if (!minDate || s.meta.startTime < minDate) minDate = s.meta.startTime;
    }
    if (s.meta.endTime) {
      if (!maxDate || s.meta.endTime > maxDate) maxDate = s.meta.endTime;
    }
  }

  return {
    totalSessions: sessions.length,
    claudeSessions: claudeCount,
    cursorSessions: cursorCount,
    totalToolCalls: toolCalls.length, // 仅 skill + mcp（已过滤 builtin）
    callsByType: byType,
    dateRange: {
      start: minDate ? minDate.toISOString() : null,
      end: maxDate ? maxDate.toISOString() : null,
    },
  };
}

/**
 * 构建 Skill 使用统计
 */
function buildSkillStats(toolCalls, env) {
  const usageMap = {};

  for (const tc of toolCalls) {
    if (tc.type === 'skill' && tc.skillName) {
      usageMap[tc.skillName] = (usageMap[tc.skillName] || 0) + 1;
    }
  }

  // 排行
  const ranked = Object.entries(usageMap)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  // 所有可用 skills（合并 Claude + Cursor）
  const allAvailable = new Set([
    ...env.claudeSkills,
    ...env.cursorSkills,
  ]);

  // 从未使用
  const used = new Set(ranked.map(r => r.name));
  const neverUsed = Array.from(allAvailable).filter(s => !used.has(s)).sort();

  return { ranked, neverUsed, totalAvailable: allAvailable.size };
}

/**
 * 构建 MCP 使用统计
 */
function buildMcpStats(toolCalls, env) {
  const usageMap = {};

  for (const tc of toolCalls) {
    if (tc.type === 'mcp') {
      // 统一 key：server/tool 格式
      const key = tc.detail || tc.name;
      usageMap[key] = (usageMap[key] || 0) + 1;
    }
  }

  // 排行
  const ranked = Object.entries(usageMap)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  // 所有已配置的 MCP servers
  const allServers = new Set([
    ...env.claudeMcps.map(m => m.name),
    ...env.cursorMcps.map(m => m.name),
  ]);

  // 已使用的 server
  const usedServers = new Set();
  for (const tc of toolCalls) {
    if (tc.type === 'mcp' && tc.mcpServer) {
      usedServers.add(tc.mcpServer);
    }
  }
  const neverUsed = Array.from(allServers).filter(s => !usedServers.has(s)).sort();

  return { ranked, neverUsed, totalAvailable: allServers.size };
}

/**
 * 构建 Rule 使用统计
 */
function buildRuleStats(ruleMatches, env) {
  const usageMap = {};

  // 统计每个 rule 被多少会话触发
  for (const [, matches] of ruleMatches) {
    for (const m of matches) {
      usageMap[m.ruleName] = (usageMap[m.ruleName] || 0) + 1;
    }
  }

  // 排行
  const ranked = Object.entries(usageMap)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  // 所有可用 rules
  const allAvailable = new Set([
    ...env.claudeRules.map(r => r.name),
    ...env.cursorRules.map(r => r.name),
  ]);

  // 从未触发
  const used = new Set(ranked.map(r => r.name));
  const neverUsed = Array.from(allAvailable).filter(r => !used.has(r)).sort();

  return { ranked, neverUsed, totalAvailable: allAvailable.size };
}

/**
 * 构建按天时间线数据
 */
function buildTimeline(toolCalls) {
  const dayMap = {};

  for (const tc of toolCalls) {
    let dateStr;
    if (tc.timestamp) {
      const d = new Date(tc.timestamp);
      dateStr = d.toISOString().slice(0, 10);
    } else {
      dateStr = 'unknown';
    }

    if (!dayMap[dateStr]) {
      dayMap[dateStr] = { date: dateStr, skill: 0, mcp: 0, total: 0 };
    }
    dayMap[dateStr][tc.type]++;
    dayMap[dateStr].total++;
  }

  return Object.values(dayMap).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * 构建按项目统计
 */
function buildProjectStats(sessions, toolCalls) {
  const projectMap = {};

  for (const tc of toolCalls) {
    const proj = tc.project || 'unknown';
    if (!projectMap[proj]) {
      projectMap[proj] = { project: proj, calls: 0, sources: new Set() };
    }
    projectMap[proj].calls++;
    projectMap[proj].sources.add(tc.source);
  }

  return Object.values(projectMap)
    .map(p => ({ ...p, sources: Array.from(p.sources) }))
    .sort((a, b) => b.calls - a.calls);
}

/**
 * 构建会话列表概要
 */
function buildSessionList(sessions, ruleMatches) {
  return sessions.map(s => {
    const sid = s.meta.sessionId || s.filePath;
    const rules = ruleMatches.get(sid) || [];

    return {
      sessionId: sid,
      source: s.source,
      project: s.meta.project,
      cwd: s.meta.cwd,
      startTime: s.meta.startTime ? s.meta.startTime.toISOString() : null,
      endTime: s.meta.endTime ? s.meta.endTime.toISOString() : null,
      toolCallCount: s.toolCalls.filter(tc => tc.type !== 'builtin').length,
      skillCount: s.toolCalls.filter(tc => tc.type === 'skill').length,
      mcpCount: s.toolCalls.filter(tc => tc.type === 'mcp').length,
      matchedRules: rules.map(r => r.ruleName),
    };
  }).sort((a, b) => {
    // 按开始时间降序（最近的在前）
    const ta = a.startTime || '';
    const tb = b.startTime || '';
    return tb.localeCompare(ta);
  });
}

module.exports = {
  aggregate,
  buildOverview,
  buildSkillStats,
  buildMcpStats,
  buildRuleStats,
  buildTimeline,
  buildProjectStats,
  buildSessionList,
};
