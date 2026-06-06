/**
 * Cursor IDE 会话 JSONL 解析器
 *
 * 解析 cursor/projects 下的 agent-transcripts JSONL 会话文件，
 * 提取 tool_use（内置工具/MCP 调用）、assistant 文本内容。
 *
 * Cursor 的 JSONL 格式与 Claude 不同：
 *   - 使用 role 字段而非 type
 *   - MCP 调用通过 call_mcp_tool/CallMcpTool 封装
 *   - 无 timestamp 字段，使用行序号排序
 *
 * @author Luoyu
 * @date 2026-06-06
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { globSync } = require('glob');

// Cursor 项目数据根目录
const CURSOR_PROJECTS_DIR = path.join(os.homedir(), '.cursor', 'projects');

/**
 * 从 Cursor 目录名还原项目路径
 * 格式：Users-luoyu-WS-xxx → /Users/luoyu/WS/xxx
 *
 * @param {string} dirName - 目录名
 * @returns {string} 还原的路径
 */
function restoreProjectPath(dirName) {
  // 尝试智能还原：检测常见路径前缀
  const segments = dirName.split('-');
  if (segments.length >= 2) {
    return '/' + dirName.replace(/-/g, '/');
  }
  return dirName;
}

/**
 * 解析 MCP 工具调用（call_mcp_tool / CallMcpTool）
 *
 * @param {object} input - 工具的 input 字段
 * @returns {object} { mcpServer, mcpTool, mcpUri }
 */
function parseCursorMcpCall(input) {
  const server = input.server || input.server_name || '';
  const toolName = input.toolName || input.tool_name || '';
  const uri = input.uri || '';

  return {
    mcpServer: server.replace(/^(user-|cursor-)/, ''),
    mcpTool: toolName,
    mcpUri: uri,
  };
}

/**
 * 解析单个 Cursor JSONL 会话文件
 *
 * @param {string} filePath - JSONL 文件绝对路径
 * @returns {object} 会话解析结果
 */
function parseCursorSession(filePath) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const lines = content.split('\n').filter(Boolean);

  // 会话元信息
  const meta = {
    sessionId: '',
    cwd: '',
    startTime: null,
    endTime: null,
    project: '',
  };

  // 从文件路径提取 sessionId 和项目目录名
  const sessionDir = path.basename(path.dirname(filePath));
  meta.sessionId = sessionDir;

  // 从上级目录名还原项目路径
  // agent-transcripts 的上级目录就是项目目录
  const projectDir = path.basename(path.dirname(path.dirname(filePath)));
  meta.cwd = restoreProjectPath(projectDir);
  meta.project = projectDir.split('-').filter(Boolean).pop() || 'unknown';

  // 所有 tool 调用
  const toolCalls = [];

  // assistant 文本内容（供 rule 匹配）
  const assistantTexts = [];

  // 逐行解析
  for (let i = 0; i < lines.length; i++) {
    let entry;
    try {
      entry = JSON.parse(lines[i]);
    } catch {
      continue;
    }

    // 只处理 assistant 消息
    if (entry.role !== 'assistant') continue;

    const msg = entry.message;
    if (!msg || typeof msg !== 'object' || !Array.isArray(msg.content)) continue;

    for (const block of msg.content) {
      if (typeof block !== 'object' || block === null) continue;

      // 提取 tool_use
      if (block.type === 'tool_use') {
        const toolName = block.name || '';
        const toolInput = block.input || {};

        let type = 'builtin';
        let detail = '';
        let skillName = '';
        let mcpServer = '';
        let mcpTool = '';
        let mcpUri = '';

        // Cursor 的 MCP 调用通过 call_mcp_tool / CallMcpTool 封装
        if (toolName === 'call_mcp_tool' || toolName === 'CallMcpTool') {
          type = 'mcp';
          const parsed = parseCursorMcpCall(toolInput);
          mcpServer = parsed.mcpServer;
          mcpTool = parsed.mcpTool;
          mcpUri = parsed.mcpUri;
          detail = mcpTool ? `${mcpServer}/${mcpTool}` : `${mcpServer}/${mcpUri}`;
        } else if (toolName === 'fetch_mcp_resource') {
          type = 'mcp';
          const parsed = parseCursorMcpCall(toolInput);
          mcpServer = parsed.mcpServer;
          mcpUri = parsed.mcpUri;
          detail = `resource:${mcpServer}/${mcpUri}`;
        } else {
          // Cursor 普通内置工具
          detail = toolName;
        }

        toolCalls.push({
          type,               // 'builtin' | 'mcp'（Cursor 没有 Skill 工具）
          name: toolName,     // 原始工具名
          detail,             // 可读描述
          skillName,
          mcpServer,
          mcpTool,
          mcpUri,
          input: toolInput,
          timestamp: null,    // Cursor 无 timestamp
          order: i,           // 行序号作为排序键
        });
      }

      // 提取文本内容
      if (block.type === 'text' && typeof block.text === 'string') {
        // 跳过 [REDACTED] 内容
        if (block.text.trim() !== '[REDACTED]') {
          assistantTexts.push(block.text);
        }
      }
    }
  }

  // 按行序号降序（最近的调用在前）
  toolCalls.sort((a, b) => b.order - a.order);

  // 尝试从文件系统时间推断会话时间
  try {
    const stat = fs.statSync(filePath);
    meta.startTime = stat.birthtime;
    meta.endTime = stat.mtime;
  } catch {
    // 忽略
  }

  return {
    source: 'cursor',
    filePath,
    meta,
    toolCalls,
    assistantTexts,
    loadedSkills: [],  // Cursor 没有 skill_listing 机制
  };
}

/**
 * 解析所有 Cursor Agent 会话
 *
 * @returns {Array<object>} 所有会话的解析结果
 */
function parseAllCursorSessions() {
  // 查找所有 agent-transcripts 下的 JSONL 文件
  const pattern = path.join(CURSOR_PROJECTS_DIR, '*', 'agent-transcripts', '*', '*.jsonl').replace(/\\/g, '/');
  const files = globSync(pattern);

  const sessions = [];
  for (const file of files) {
    try {
      const session = parseCursorSession(file);
      // 跳过无任何内容的空会话
      if (session.toolCalls.length > 0 || session.assistantTexts.length > 0) {
        sessions.push(session);
      }
    } catch (err) {
      console.error(`[Cursor Parser] 解析失败: ${file}`, err.message);
    }
  }

  return sessions;
}

module.exports = {
  parseCursorSession,
  parseAllCursorSessions,
  restoreProjectPath,
  parseCursorMcpCall,
};
