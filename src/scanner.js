/**
 * 环境扫描器 — 扫描可用的 Skills、MCP Servers、Rules
 *
 * 扫描 ~/.claude/ 和 ~/.cursor/ 下的目录和配置文件，
 * 生成完整的能力清单，供统计「从未使用」的工具。
 *
 * @author Luoyu
 * @date 2026-06-06
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const HOME = os.homedir();

/**
 * 扫描指定目录下的 skill 子目录名
 *
 * @param {string} dirPath - skills 目录路径
 * @returns {Array<string>} skill 名称列表
 */
function scanSkillDir(dirPath) {
  if (!fs.existsSync(dirPath)) return [];
  try {
    return fs.readdirSync(dirPath, { withFileTypes: true })
      .filter(d => d.isDirectory() || d.isSymbolicLink())
      .map(d => d.name)
      .filter(n => !n.startsWith('.'));
  } catch {
    return [];
  }
}

/**
 * 读取 JSON 文件，解析失败返回 null
 *
 * @param {string} filePath - JSON 文件路径
 * @returns {object|null}
 */
function readJsonFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return null;
  }
}

/**
 * 扫描 rules 目录下的文件
 *
 * @param {string} dirPath - rules 目录路径
 * @returns {Array<object>} rule 文件信息 { name, fileName, content, keywords, source }
 */
function scanRuleDir(dirPath, source) {
  if (!fs.existsSync(dirPath)) return [];
  const rules = [];
  try {
    const files = fs.readdirSync(dirPath).filter(f =>
      f.endsWith('.md') || f.endsWith('.mdc')
    );
    for (const file of files) {
      const fullPath = path.join(dirPath, file);
      try {
        const content = fs.readFileSync(fullPath, 'utf-8');
        // 从文件名提取 rule 名称（去掉扩展名）
        const name = file.replace(/\.(md|mdc)$/, '');
        // 提取关键词：取标题行和非空内容行
        const keywords = extractRuleKeywords(content);
        rules.push({
          name,
          fileName: file,
          filePath: fullPath,
          content,
          keywords,
          source,
        });
      } catch {
        // 忽略读取错误
      }
    }
  } catch {
    // 忽略目录不存在
  }
  return rules;
}

/**
 * 从 rule 文件内容中提取特征关键词
 * 策略：提取标题行、加粗文本、中英文关键短语
 *
 * @param {string} content - rule 文件内容
 * @returns {Array<string>} 关键词列表
 */
function extractRuleKeywords(content) {
  const keywords = new Set();

  // 提取 markdown 标题
  const headingRegex = /^#{1,3}\s+(.+)$/gm;
  let match;
  while ((match = headingRegex.exec(content)) !== null) {
    const heading = match[1].trim();
    // 标题中的关键词（去掉符号）
    if (heading.length > 1 && heading.length < 50) {
      keywords.add(heading);
    }
  }

  // 提取加粗文本
  const boldRegex = /\*\*(.+?)\*\*/g;
  while ((match = boldRegex.exec(content)) !== null) {
    const bold = match[1].trim();
    if (bold.length > 2 && bold.length < 60) {
      keywords.add(bold);
    }
  }

  // 提取代码块中的类名模式（如 XxxEntity, XxxService 等）
  const classNameRegex = /`([A-Z][a-zA-Z0-9]+(?:Entity|Service|DTO|VO|DAO|Controller|Config|Constants|Exception|ErrorCode|Utils|Util|Impl))/g;
  while ((match = classNameRegex.exec(content)) !== null) {
    keywords.add(match[1]);
  }

  // 提取「强制」「禁止」「必须」等约束关键词所在的行
  const constraintLines = content.split('\n').filter(line =>
    /强制|禁止|必须|不得|不能|required|must|forbidden|prohibited/i.test(line)
  );
  for (const line of constraintLines) {
    const trimmed = line.trim().replace(/^[#\-*>\s]+/, '');
    if (trimmed.length > 3 && trimmed.length < 100) {
      keywords.add(trimmed);
    }
  }

  return Array.from(keywords);
}

/**
 * 从 MCP 配置文件中提取服务器列表
 *
 * @param {string} configPath - mcp.json 路径
 * @returns {Array<object>} { name, command }
 */
function scanMcpConfig(configPath) {
  const config = readJsonFile(configPath);
  if (!config) return [];

  const servers = [];
  const mcpServers = config.mcpServers || {};
  for (const [name, conf] of Object.entries(mcpServers)) {
    servers.push({
      name,
      command: conf.command || '',
      args: conf.args || [],
    });
  }
  return servers;
}

/**
 * 完整环境扫描
 *
 * @returns {object} { claudeSkills, cursorSkills, claudeRules, cursorRules, claudeMcps, cursorMcps }
 */
function scanEnvironment() {
  // ---- Claude Skills ----
  const claudeSkills = scanSkillDir(path.join(HOME, '.claude', 'skills'));

  // ---- Cursor Skills ----
  const cursorSkills = [
    ...scanSkillDir(path.join(HOME, '.cursor', 'skills')),
    ...scanSkillDir(path.join(HOME, '.cursor', 'skills-cursor')),
  ];

  // ---- Claude Rules ----
  const claudeRules = scanRuleDir(path.join(HOME, '.claude', 'rules'), 'claude');

  // ---- Cursor Rules ----
  const cursorRules = scanRuleDir(path.join(HOME, '.cursor', 'rules'), 'cursor');

  // ---- Claude MCP Servers ----
  const claudeMcps = [
    ...scanMcpConfig(path.join(HOME, '.claude', '.mcp.json')),
    // settings.json 中也可能有 mcpServers
    ...scanMcpConfig(path.join(HOME, '.claude', 'settings.json')),
  ];

  // ---- Cursor MCP Servers ----
  const cursorMcps = scanMcpConfig(path.join(HOME, '.cursor', 'mcp.json'));

  return {
    claudeSkills,
    cursorSkills,
    claudeRules,
    cursorRules,
    claudeMcps,
    cursorMcps,
  };
}

module.exports = {
  scanEnvironment,
  scanSkillDir,
  scanRuleDir,
  scanMcpConfig,
  extractRuleKeywords,
};
