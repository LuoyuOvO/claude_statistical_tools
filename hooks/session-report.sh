#!/bin/bash
# ============================================================
# Claude Code 会话结束 Hook — 输出本次会话工具使用报告
#
# 注册方式：在 ~/.claude/settings.json 的 hooks 中添加：
#   "hooks": {
#     "Stop": [{
#       "type": "command",
#       "command": "bash /path/to/claude_statistical_tools/hooks/session-report.sh"
#     }]
#   }
#
# 也可手动执行测试：
#   SESSION_FILE=~/.claude/projects/.../xxx.jsonl bash session-report.sh
# ============================================================

# 颜色定义
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
BLUE='\033[0;34m'
PURPLE='\033[0;35m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m' # No Color

# 报告输出目录
REPORT_DIR="$HOME/.claude/session-reports"
mkdir -p "$REPORT_DIR"

# 获取最新的会话文件（如果未通过环境变量指定）
if [ -z "$SESSION_FILE" ]; then
  # 查找最近修改的 JSONL 文件
  SESSION_FILE=$(find ~/.claude/projects -name "*.jsonl" -type f -maxdepth 2 2>/dev/null | xargs ls -t 2>/dev/null | head -1)
fi

if [ -z "$SESSION_FILE" ] || [ ! -f "$SESSION_FILE" ]; then
  echo -e "${RED}未找到会话文件${NC}"
  exit 0
fi

# 使用 node 解析会话文件并生成报告
REPORT=$(node -e "
const fs = require('fs');
const path = require('path');

try {
  const content = fs.readFileSync('$SESSION_FILE', 'utf-8');
  const lines = content.split('\n').filter(Boolean);

  const tools = { skill: {}, mcp: {} };
  let sessionStart = null;
  let sessionEnd = null;
  let project = '';
  let sessionId = '';

  for (const line of lines) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }

    // 元信息
    if (entry.sessionId && !sessionId) sessionId = entry.sessionId;
    if (entry.cwd && !project) project = entry.cwd.split('/').pop();
    if (entry.timestamp) {
      const ts = new Date(entry.timestamp);
      if (!sessionStart || ts < sessionStart) sessionStart = ts;
      if (!sessionEnd || ts > sessionEnd) sessionEnd = ts;
    }

    // 提取 tool_use（仅 skill 和 mcp，屏蔽 builtin）
    if (entry.type === 'assistant' && entry.message && Array.isArray(entry.message.content)) {
      for (const block of entry.message.content) {
        if (block.type === 'tool_use') {
          const name = block.name || '';
          if (name === 'Skill') {
            const skill = (block.input || {}).skill || 'unknown';
            tools.skill[skill] = (tools.skill[skill] || 0) + 1;
          } else if (name.startsWith('mcp__')) {
            tools.mcp[name] = (tools.mcp[name] || 0) + 1;
          }
          // builtin 工具已屏蔽，不再记录
        }
      }
    }
  }

  // 计算持续时间
  let duration = 'N/A';
  if (sessionStart && sessionEnd) {
    const mins = Math.round((sessionEnd - sessionStart) / 60000);
    if (mins >= 60) {
      duration = Math.floor(mins / 60) + 'h ' + (mins % 60) + 'min';
    } else {
      duration = mins + 'min';
    }
  }

  const totalCalls = Object.values(tools.skill).reduce((a,b) => a+b, 0)
    + Object.values(tools.mcp).reduce((a,b) => a+b, 0);

  // 输出 JSON
  const result = {
    sessionId,
    project,
    duration,
    totalCalls,
    startTime: sessionStart ? sessionStart.toISOString() : '',
    endTime: sessionEnd ? sessionEnd.toISOString() : '',
    skills: Object.entries(tools.skill).sort((a,b) => b[1]-a[1]),
    mcps: Object.entries(tools.mcp).sort((a,b) => b[1]-a[1]),
  };

  console.log(JSON.stringify(result));
} catch (err) {
  console.error(JSON.stringify({ error: err.message }));
}
" 2>/dev/null)

if [ -z "$REPORT" ]; then
  echo -e "${RED}解析会话失败${NC}"
  exit 0
fi

# 检查是否有错误
ERROR=$(echo "$REPORT" | node -e "const d=require('fs').readFileSync(0,'utf8'); const j=JSON.parse(d); if(j.error) process.stdout.write(j.error);" 2>/dev/null)
if [ -n "$ERROR" ]; then
  echo -e "${RED}解析错误: $ERROR${NC}"
  exit 0
fi

# ---- 终端输出 ----
echo ""
echo -e "${BOLD}${CYAN}╔══════════════════════════════════════════════╗${NC}"
echo -e "${BOLD}${CYAN}║${NC}  ${BOLD}📋 Session Tool Usage Report${NC}               ${BOLD}${CYAN}║${NC}"
echo -e "${BOLD}${CYAN}╠══════════════════════════════════════════════╣${NC}"

# 项目和时长
PROJECT=$(echo "$REPORT" | node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(0,'utf8')).project || 'unknown')")
DURATION=$(echo "$REPORT" | node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(0,'utf8')).duration || 'N/A')")
TOTAL=$(echo "$REPORT" | node -e "process.stdout.write(String(JSON.parse(require('fs').readFileSync(0,'utf8')).totalCalls || 0))")

echo -e "${BOLD}${CYAN}║${NC}  ${BOLD}Project:${NC} $PROJECT                           ${BOLD}${CYAN}║${NC}"
echo -e "${BOLD}${CYAN}║${NC}  ${BOLD}Duration:${NC} $DURATION  |  ${BOLD}Calls:${NC} $TOTAL           ${BOLD}${CYAN}║${NC}"
echo -e "${BOLD}${CYAN}╠══════════════════════════════════════════════╣${NC}"

# Skills
echo "$REPORT" | node -e "
const d = JSON.parse(require('fs').readFileSync(0,'utf8'));
if (d.skills.length > 0) {
  const list = d.skills.map(([n,c]) => n + ' (' + c + 'x)').join(', ');
  console.log('║  ✨ Skills: ' + list);
}
" 2>/dev/null

# MCPs
echo "$REPORT" | node -e "
const d = JSON.parse(require('fs').readFileSync(0,'utf8'));
if (d.mcps.length > 0) {
  const list = d.mcps.map(([n,c]) => n.replace('mcp__','') + ' (' + c + 'x)').join(', ');
  if (list.length > 50) {
    console.log('║  🔌 MCPs: ' + list.slice(0, 47) + '...');
  } else {
    console.log('║  🔌 MCPs: ' + list);
  }
}
" 2>/dev/null

echo -e "${BOLD}${CYAN}╚══════════════════════════════════════════════╝${NC}"
echo ""

# ---- 写入 Markdown 文件 ----
REPORT_FILE="$REPORT_DIR/$(date +%Y-%m-%d_%H-%M-%S).md"

node -e "
const d = JSON.parse(require('fs').readFileSync(0,'utf8'));
let md = '# 📋 Session Tool Usage Report\\n\\n';
md += '- **Project**: ' + (d.project || 'unknown') + '\\n';
md += '- **Duration**: ' + (d.duration || 'N/A') + '\\n';
md += '- **Total Calls**: ' + d.totalCalls + '\\n';
md += '- **Start**: ' + (d.startTime || 'N/A') + '\\n';
md += '- **End**: ' + (d.endTime || 'N/A') + '\\n\\n';

if (d.skills.length > 0) {
  md += '## ✨ Skills\\n\\n';
  for (const [n, c] of d.skills) md += '- \`' + n + '\`: ' + c + 'x\\n';
  md += '\\n';
}

if (d.mcps.length > 0) {
  md += '## 🔌 MCP Tools\\n\\n';
  for (const [n, c] of d.mcps) md += '- \`' + n + '\`: ' + c + 'x\\n';
  md += '\\n';
}

require('fs').writeFileSync('$REPORT_FILE', md);
console.log('Report written to: $REPORT_FILE');
" <<< "$REPORT" 2>/dev/null

echo -e "${GREEN}Report saved: ${REPORT_FILE}${NC}"
