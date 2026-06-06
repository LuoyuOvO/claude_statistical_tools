/**
 * Claude Code 会话 JSONL 解析器
 *
 * 解析 ~/.claude/projects/ 下所有 JSONL 会话文件，
 * 提取 tool_use（内置工具/Skill/MCP）、assistant 文本内容。
 *
 * @author Luoyu
 * @date 2026-06-06
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { globSync } = require('glob');

// Claude 会话数据根目录
const CLAUDE_PROJECTS_DIR = path.join(os.homedir(), '.claude', 'projects');

// 判断是否为 MCP 工具名（mcp__servername__toolname 格式）
function isMcpTool(name) {
  return typeof name === 'string' && name.startsWith('mcp__');
}

// 从 MCP 工具名中提取 server 名称
function extractMcpServer(name) {
  if (!isMcpTool(name)) return null;
  const parts = name.split('__');
  return parts.length >= 2 ? parts[1] : null;
}

// 从 MCP 工具名中提取实际工具名
function extractMcpToolName(name) {
  if (!isMcpTool(name)) return null;
  const parts = name.split('__');
  return parts.length >= 3 ? parts.slice(2).join('__') : null;
}

/**
 * 解析单个 Claude JSONL 会话文件
 *
 * @param {string} filePath - JSONL 文件绝对路径
 * @returns {object} 会话解析结果
 */
function parseClaudeSession(filePath) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const lines = content.split('\n').filter(Boolean);

  // 会话元信息（从第一条记录中提取）
  const meta = {
    sessionId: '',
    cwd: '',
    gitBranch: '',
    version: '',
    startTime: null,
    endTime: null,
    project: '',
  };

  // 该会话中所有 tool 调用
  const toolCalls = [];

  // assistant 的文本回复（供 rule 匹配使用）
  const assistantTexts = [];

  // 该会话加载的 skill 列表
  const loadedSkills = [];

  // 逐行解析 JSONL
  for (let i = 0; i < lines.length; i++) {
    let entry;
    try {
      entry = JSON.parse(lines[i]);
    } catch {
      continue;
    }

    // 提取元信息
    if (entry.sessionId && !meta.sessionId) {
      meta.sessionId = entry.sessionId;
    }
    if (entry.cwd && !meta.cwd) {
      meta.cwd = entry.cwd;
    }
    if (entry.gitBranch && !meta.gitBranch) {
      meta.gitBranch = entry.gitBranch;
    }
    if (entry.version && !meta.version) {
      meta.version = entry.version;
    }

    // 处理时间戳
    if (entry.timestamp) {
      const ts = new Date(entry.timestamp);
      if (!meta.startTime || ts < meta.startTime) {
        meta.startTime = ts;
      }
      if (!meta.endTime || ts > meta.endTime) {
        meta.endTime = ts;
      }
    }

    // 处理 assistant 消息 — 提取 tool_use 和文本内容
    if (entry.type === 'assistant') {
      const msg = entry.message;
      if (msg && typeof msg === 'object' && Array.isArray(msg.content)) {
        for (const block of msg.content) {
          if (typeof block !== 'object' || block === null) continue;

          // 提取 tool_use
          if (block.type === 'tool_use') {
            const toolName = block.name || '';
            const toolInput = block.input || {};

            // 分类：skill / mcp / builtin
            let type = 'builtin';
            let detail = '';
            let skillName = '';
            let mcpServer = '';
            let mcpTool = '';

            if (toolName === 'Skill') {
              type = 'skill';
              skillName = toolInput.skill || '';
              detail = skillName;
            } else if (isMcpTool(toolName)) {
              type = 'mcp';
              mcpServer = extractMcpServer(toolName);
              mcpTool = extractMcpToolName(toolName);
              detail = `${mcpServer}/${mcpTool}`;
            } else {
              detail = toolName;
            }

            toolCalls.push({
              type,               // 'builtin' | 'skill' | 'mcp'
              name: toolName,     // 原始工具名
              detail,             // 可读描述
              skillName,
              mcpServer,
              mcpTool,
              input: toolInput,
              timestamp: entry.timestamp || null,
              order: i,           // 行序号，用于无 timestamp 时排序
            });
          }

          // 提取 assistant 文本内容（供 rule 匹配）
          if (block.type === 'text' && typeof block.text === 'string') {
            assistantTexts.push(block.text);
          }
        }
      }
    }

    // 处理 attachment — 提取 skill_listing
    if (entry.type === 'attachment' && entry.attachment) {
      const att = entry.attachment;
      if (att.type === 'skill_listing' && typeof att.content === 'string') {
        // skill_listing 内容是 "- skill_name: description" 格式的列表
        const skillLines = att.content.split('\n');
        for (const sl of skillLines) {
          const match = sl.match(/^-\s+(\S+):/);
          if (match) {
            loadedSkills.push(match[1]);
          }
        }
      }
    }
  }

  // 从目录名还原项目路径
  // 目录格式：-Users-luoyu-WS-xxx → /Users/luoyu/WS/xxx
  if (!meta.cwd) {
    const dirName = path.basename(path.dirname(filePath));
    meta.cwd = '/' + dirName.replace(/^-/, '').replace(/-/g, '/');
  }
  meta.project = meta.cwd.split('/').filter(Boolean).pop() || 'unknown';

  // 按时间降序排列 tool 调用
  toolCalls.sort((a, b) => {
    if (a.timestamp && b.timestamp) {
      return new Date(b.timestamp) - new Date(a.timestamp);
    }
    return b.order - a.order;
  });

  return {
    source: 'claude',
    filePath,
    meta,
    toolCalls,
    assistantTexts,
    loadedSkills,
  };
}

/**
 * 解析所有 Claude Code 会话
 *
 * @returns {Array<object>} 所有会话的解析结果
 */
function parseAllClaudeSessions() {
  // 查找所有 JSONL 文件
  const pattern = path.join(CLAUDE_PROJECTS_DIR, '**', '*.jsonl').replace(/\\/g, '/');
  const files = globSync(pattern, {
    ignore: ['**/node_modules/**'],
  });

  const sessions = [];
  for (const file of files) {
    try {
      const session = parseClaudeSession(file);
      // 跳过无任何 tool 调用的空会话
      if (session.toolCalls.length > 0 || session.assistantTexts.length > 0) {
        sessions.push(session);
      }
    } catch (err) {
      console.error(`[Claude Parser] 解析失败: ${file}`, err.message);
    }
  }

  return sessions;
}

module.exports = {
  parseClaudeSession,
  parseAllClaudeSessions,
  isMcpTool,
  extractMcpServer,
  extractMcpToolName,
};
