/**
 * Rule 内容匹配引擎
 *
 * 加载 rule 文件内容，提取特征关键词，
 * 扫描 assistant 回复文本进行内容匹配，
 * 判断每个会话触发了哪些 rule。
 *
 * @author Luoyu
 * @date 2026-06-06
 */

/**
 * 对单个会话匹配所有 rules
 *
 * 匹配策略：
 * 1. 每个 rule 有若干关键词（由 scanner.js 提取）
 * 2. 将会话中所有 assistant 文本合并
 * 3. 检查每个 rule 的关键词在文本中的命中数
 * 4. 命中数 >= 阈值（默认 2 个关键词）标记为「触发了此 rule」
 *
 * @param {object} session - 会话对象（含 assistantTexts）
 * @param {Array<object>} rules - rule 列表（含 keywords）
 * @param {object} options - 配置 { minKeywordHits: 2 }
 * @returns {Array<object>} 匹配结果 [{ ruleName, hits, matchedKeywords, source }]
 */
function matchRulesForSession(session, rules, options = {}) {
  const minHits = options.minKeywordHits || 2;

  // 合并会话中的所有 assistant 文本
  const fullText = (session.assistantTexts || []).join('\n').toLowerCase();
  if (!fullText.trim()) return [];

  const matches = [];

  for (const rule of rules) {
    const matchedKeywords = [];
    const ruleKeywords = rule.keywords || [];

    for (const kw of ruleKeywords) {
      // 关键词匹配（不区分大小写）
      if (fullText.includes(kw.toLowerCase())) {
        matchedKeywords.push(kw);
      }
    }

    // 命中数达到阈值才认为触发了该 rule
    if (matchedKeywords.length >= minHits) {
      matches.push({
        ruleName: rule.name,
        hits: matchedKeywords.length,
        matchedKeywords,
        source: rule.source,
      });
    }
  }

  return matches;
}

/**
 * 对所有会话匹配所有 rules
 *
 * @param {Array<object>} sessions - 所有会话
 * @param {Array<object>} rules - 所有 rules
 * @param {object} options - 配置
 * @returns {Map<string, Array<object>>} sessionId → 匹配结果
 */
function matchAllRules(sessions, rules, options = {}) {
  const resultMap = new Map();

  for (const session of sessions) {
    const sid = session.meta.sessionId || session.filePath;
    const matches = matchRulesForSession(session, rules, options);
    resultMap.set(sid, matches);
  }

  return resultMap;
}

/**
 * 统计 rule 使用频次
 *
 * @param {Map<string, Array<object>>} matchResults - matchAllRules 的结果
 * @returns {Array<object>} [{ name, count, totalHits, sources }]
 */
function aggregateRuleStats(matchResults) {
  const stats = {};

  for (const [, matches] of matchResults) {
    for (const m of matches) {
      if (!stats[m.ruleName]) {
        stats[m.ruleName] = {
          name: m.ruleName,
          count: 0,
          totalHits: 0,
          sources: new Set(),
        };
      }
      stats[m.ruleName].count += 1;
      stats[m.ruleName].totalHits += m.hits;
      stats[m.ruleName].sources.add(m.source);
    }
  }

  // 转换 Set → Array
  return Object.values(stats).map(s => ({
    ...s,
    sources: Array.from(s.sources),
  })).sort((a, b) => b.count - a.count);
}

module.exports = {
  matchRulesForSession,
  matchAllRules,
  aggregateRuleStats,
};
