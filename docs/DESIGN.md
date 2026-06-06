# Claude & Cursor 统计分析工具 — 详细设计文档

> **版本**：v1.0  
> **作者**：Luoyu  
> **日期**：2026-06-06  
> **仓库**：https://github.com/LuoyuOvO/claude_statistical_tools

---

## 1. 项目概述

### 1.1 背景

在日常使用 Claude Code 和 Cursor IDE 进行开发时，用户配置了大量的 Skills、MCP Servers 和 Rules。但缺乏一个工具来回答以下问题：

- 哪些 Skill / MCP / Rule 真正被使用了？使用频率如何？
- 哪些配置了但从未被触发，属于"无效配置"？
- 每次会话中具体调用了哪些能力工具？调用顺序如何？
- 使用趋势随时间如何变化？

### 1.2 目标

构建一个**统计分析工具**，解析 Claude Code 和 Cursor IDE 的会话日志，统计 Skill、MCP、Rule 的使用情况，提供：

1. **交互式 Web 仪表盘**（SPA 单页应用）
2. **RESTful API**（供二次开发）
3. **会话结束自动报告**（终端输出 + Markdown 文件）

### 1.3 设计原则

- **只聚焦 Skill / MCP / Rule**：屏蔽 Bash、Read、Edit、Write 等基础内置命令
- **零配置启动**：`npm start` 即可运行，自动扫描本机数据
- **轻量无构建**：纯 Node.js + 原生 HTML/CSS/JS + Chart.js CDN
- **只读不写**：不修改任何 Claude / Cursor 的原始数据文件

---

## 2. 系统架构

```
┌─────────────────────────────────────────────────────────┐
│                     用户浏览器                            │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐               │
│  │ 📊 概览   │  │ 🏆 排行榜 │  │ 💬 会话   │               │
│  └──────────┘  └──────────┘  └──────────┘               │
│         Chart.js 图表 + 原生 JS                           │
└───────────────────────┬─────────────────────────────────┘
                        │ HTTP (REST API)
┌───────────────────────▼─────────────────────────────────┐
│                 Express API Server (:3456)                │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐               │
│  │ /api/     │  │ /api/    │  │ /api/    │               │
│  │ overview  │  │ stats/*  │  │ sessions │               │
│  └──────────┘  └──────────┘  └──────────┘               │
└────┬──────────┬──────────┬──────────────────────────────┘
     │          │          │
┌────▼───┐ ┌────▼───┐ ┌────▼────┐
│ Parser │ │Scanner │ │ Rule    │   ← 数据解析层（启动时加载，内存缓存）
│ Claude │ │ Skills │ │ Matcher │
│ Parser │ │ MCPs   │ │         │
│ Cursor │ │ Rules  │ │         │
└────┬───┘ └────┬───┘ └────┬────┘
     │          │          │
┌────▼──────────▼──────────▼────┐
│        Aggregator              │   ← 数据聚合层
│  Top 10 / Never Used / Timeline│
└───────────────────────────────┘
     │
     ▼ 读取（只读）
┌─────────────────────────────────────────────────────────┐
│                    文件系统数据源                           │
│  ~/.claude/projects/**/*.jsonl    (Claude 会话)           │
│  ~/.cursor/projects/*/agent-transcripts/**/*.jsonl        │
│  ~/.claude/skills/                (Claude Skills)         │
│  ~/.cursor/skills/ + skills-cursor/ (Cursor Skills)       │
│  ~/.claude/rules/*.md             (Claude Rules)          │
│  ~/.cursor/rules/*.mdc            (Cursor Rules)          │
│  ~/.claude/.mcp.json              (Claude MCP 配置)       │
│  ~/.cursor/mcp.json               (Cursor MCP 配置)       │
└─────────────────────────────────────────────────────────┘
```

---

## 3. 数据源分析

### 3.1 Claude Code 会话数据

| 属性 | 值 |
|------|-----|
| **存储位置** | `~/.claude/projects/<project-dir>/<session-id>.jsonl` |
| **格式** | JSONL（每行一个 JSON 对象） |
| **项目目录命名** | 路径中 `/` 替换为 `-`，前缀 `-`，如 `-Users-luoyu-WS-my-project` |
| **单次扫描会话数** | 53 个 |

**JSONL 行类型**：

| type | 含义 | 关键字段 |
|------|------|----------|
| `assistant` | AI 助手回复 | `message.content[]` 含 `tool_use` 块 |
| `user` | 用户消息 | `content` |
| `system` | 系统消息 | `subtype`, `content` |
| `attachment` | 附加信息 | `attachment.type`（含 `skill_listing`） |
| `file-history-snapshot` | 文件快照 | — |
| `last-prompt` | 最后提示 | — |

**tool_use 块结构**：

```json
{
  "type": "tool_use",
  "id": "call_xxx",
  "name": "Skill" | "Read" | "mcp__playwright__browser_click" | ...,
  "input": { ... }
}
```

**工具分类规则**：

| 条件 | 分类 | 示例 |
|------|------|------|
| `name === "Skill"` | skill | `input.skill = "superpowers:brainstorming"` |
| `name.startsWith("mcp__")` | mcp | `mcp__playwright__browser_click` → server=`playwright`, tool=`browser_click` |
| 其他 | builtin（**已屏蔽**） | `Read`, `Bash`, `Edit`, `Write`, `Agent`, `TaskCreate` 等 |

**MCP 工具名解析**：

```
mcp__<servername>__<toolname>
     └─ playwright ──┘─└─ browser_click ─┘
```

提取 server 名：`name.split('__')[1]`
提取 tool 名：`name.split('__').slice(2).join('__')`

### 3.2 Cursor IDE 会话数据

| 属性 | 值 |
|------|-----|
| **存储位置** | `~/.cursor/projects/<project-dir>/agent-transcripts/<session-id>/<session-id>.jsonl` |
| **格式** | JSONL（每行一个 JSON 对象） |
| **单次扫描会话数** | 286 个 |

**JSONL 行格式**（与 Claude 不同）：

```json
{
  "role": "assistant" | "user",
  "message": {
    "content": [
      { "type": "text", "text": "..." },
      { "type": "tool_use", "name": "...", "input": { ... } }
    ]
  }
}
```

**Cursor MCP 调用格式**（与 Claude 不同，通过封装工具）：

```json
// 方式一：call_mcp_tool
{ "type": "tool_use", "name": "call_mcp_tool",
  "input": { "server": "user-gitnexus", "toolName": "impact", "arguments": {...} } }

// 方式二：CallMcpTool
{ "type": "tool_use", "name": "CallMcpTool",
  "input": { "server": "cursor-ide-browser", "toolName": "browser_navigate", "arguments": {...} } }

// 方式三：fetch_mcp_resource
{ "type": "tool_use", "name": "fetch_mcp_resource",
  "input": { "server": "user-gitnexus", "uri": "gitnexus://repo/xxx/context" } }
```

**特殊处理**：
- Cursor 无 `timestamp` 字段，使用行序号 `order` 作为排序键
- 使用文件系统 `birthtime`/`mtime` 推断会话时间
- `[REDACTED]` 文本块跳过，不纳入 Rule 匹配

### 3.3 Skills 目录

| 来源 | 路径 | 数量 | 说明 |
|------|------|------|------|
| Claude | `~/.claude/skills/` | 94 | 符号链接，需 `isSymbolicLink()` 检测 |
| Cursor | `~/.cursor/skills/` | ~94 | 同上 |
| Cursor (专属) | `~/.cursor/skills-cursor/` | 15 | Cursor 内置 skills |

**目录结构**：每个 skill 是一个子目录，包含 `SKILL.md` 文件。

### 3.4 Rules 文件

| 来源 | 路径 | 扩展名 | 数量 |
|------|------|--------|------|
| Claude | `~/.claude/rules/*.md` | `.md` | 6 |
| Cursor | `~/.cursor/rules/*.mdc` | `.mdc` | 6 |

### 3.5 MCP 配置

| 来源 | 文件 | 格式 |
|------|------|------|
| Claude | `~/.claude/.mcp.json` | `{ "mcpServers": { "name": { "command": "...", "args": [...] } } }` |
| Claude (补充) | `~/.claude/settings.json` | 同上，可能有额外 `mcpServers` |
| Cursor | `~/.cursor/mcp.json` | 同上 |

---

## 4. 模块详细设计

### 4.1 Claude 解析器 `src/parsers/claude-parser.js`

**职责**：解析 `~/.claude/projects/` 下所有 JSONL 会话文件

**核心函数**：

```
parseClaudeSession(filePath) → { source, filePath, meta, toolCalls, assistantTexts, loadedSkills }
parseAllClaudeSessions() → Array<Session>
```

**数据流**：

```
JSONL 文件
  → 逐行 JSON.parse
  → 提取 type: "assistant" 的消息
  → 遍历 message.content[]
  → 对 tool_use 块分类：
      name === "Skill"     → type: "skill", detail: skillName
      name.startsWith("mcp__") → type: "mcp", detail: "server/tool"
      其他                    → type: "builtin"
  → 提取 attachment.type === "skill_listing" 的可用 skill 列表
  → toolCalls 按 timestamp 降序排序
```

**Session 对象结构**：

```typescript
{
  source: "claude",
  filePath: string,
  meta: {
    sessionId: string,
    cwd: string,          // 工作目录
    gitBranch: string,
    version: string,      // Claude Code 版本
    startTime: Date | null,
    endTime: Date | null,
    project: string       // cwd 最后一段
  },
  toolCalls: [{
    type: "builtin" | "skill" | "mcp",
    name: string,
    detail: string,
    skillName: string,
    mcpServer: string,
    mcpTool: string,
    input: object,
    timestamp: string | null,
    order: number          // 行序号
  }],
  assistantTexts: string[],  // 供 rule 匹配
  loadedSkills: string[]     // 从 skill_listing 提取
}
```

### 4.2 Cursor 解析器 `src/parsers/cursor-parser.js`

**职责**：解析 `~/.cursor/projects/*/agent-transcripts/` 下所有 JSONL 会话文件

**与 Claude 解析器的差异**：

| 差异点 | Claude | Cursor |
|--------|--------|--------|
| 消息标识 | `type: "assistant"` | `role: "assistant"` |
| 时间戳 | `timestamp` 字段 | 无，用行序号 + 文件系统时间 |
| MCP 调用 | `name: "mcp__server__tool"` | `name: "call_mcp_tool"`, `input.server + input.toolName` |
| MCP 资源 | 无 | `name: "fetch_mcp_resource"` |
| Skill 调用 | `name: "Skill"`, `input.skill` | 无 Skill 机制 |
| REDACTED | 无 | `text: "[REDACTED]"` 需跳过 |

**MCP 调用解析**：

```javascript
// call_mcp_tool / CallMcpTool
mcpServer = input.server.replace(/^(user-|cursor-)/, '')
mcpTool   = input.toolName
detail    = `${mcpServer}/${mcpTool}`

// fetch_mcp_resource
mcpServer = input.server.replace(/^(user-|cursor-)/, '')
mcpUri    = input.uri
detail    = `resource:${mcpServer}/${mcpUri}`
```

### 4.3 环境 Scanner `src/scanner.js`

**职责**：扫描本机可用的 Skills、MCP Servers、Rules

**核心函数**：

```
scanEnvironment() → {
  claudeSkills: string[],     // 94 个 skill 名
  cursorSkills: string[],     // 109 个 skill 名
  claudeRules: Rule[],        // 6 个 rule 对象
  cursorRules: Rule[],        // 6 个 rule 对象
  claudeMcps: McpServer[],    // 2 个 MCP server
  cursorMcps: McpServer[]     // 6 个 MCP server
}
```

**Skill 扫描**：

```javascript
// 目录扫描，支持符号链接
fs.readdirSync(dirPath, { withFileTypes: true })
  .filter(d => d.isDirectory() || d.isSymbolicLink())
  .map(d => d.name)
  .filter(n => !n.startsWith('.'))
```

**Rule 对象结构**：

```typescript
{
  name: string,          // 文件名去扩展名
  fileName: string,      // 原始文件名
  filePath: string,      // 完整路径
  content: string,       // 文件内容
  keywords: string[],    // 提取的特征关键词
  source: "claude" | "cursor"
}
```

**关键词提取策略**：

| 策略 | 正则/方法 | 示例输出 |
|------|-----------|----------|
| Markdown 标题 | `/^#{1,3}\s+(.+)$/gm` | `"禁止使用内部类"`, `"命名规范"` |
| 加粗文本 | `/\*\*(.+?)\*\*/g` | `"UpperCamelCase"`, `"强制"` |
| 代码类名 | `` /`([A-Z][a-zA-Z0-9]+(?:Entity|Service|...))/g `` | `"XxxEntity"`, `"XxxServiceImpl"` |
| 约束行 | `/强制|禁止|必须|不得|required|must/i` | `"禁止使用内部类"` |

### 4.4 Rule 内容匹配引擎 `src/rule-matcher.js`

**职责**：基于关键词匹配，判断每个会话触发了哪些 Rules

**匹配算法**：

```
对每个会话：
  1. 合并所有 assistantTexts → fullText（转小写）
  2. 对每个 Rule：
     a. 遍历 rule.keywords
     b. fullText.includes(keyword.toLowerCase()) → 命中
     c. 命中关键词数 >= minKeywordHits(默认2) → 标记为「触发了此 Rule」
  3. 返回匹配结果列表
```

**核心函数**：

```
matchRulesForSession(session, rules, options?) → Array<{ ruleName, hits, matchedKeywords, source }>
matchAllRules(sessions, rules, options?) → Map<sessionId, MatchResult[]>
aggregateRuleStats(matchResults) → Array<{ name, count, totalHits, sources }>
```

**匹配结果示例**：

```json
{
  "ruleName": "java-naming-conventions",
  "hits": 5,
  "matchedKeywords": ["UpperCamelCase", "XxxEntity", "XxxServiceImpl", "XxxDTO", "XxxVO"],
  "source": "claude"
}
```

### 4.5 数据聚合器 `src/aggregator.js`

**职责**：合并所有数据源，生成统计结果

**核心函数**：

```
aggregate(claudeSessions, cursorSessions, env, ruleMatches) → {
  overview, skillStats, mcpStats, ruleStats, timeline, projectStats, sessionList
}
```

**Builtin 屏蔽**：

```javascript
// 在展平 toolCalls 时直接过滤掉 builtin 类型
if (tc.type === 'builtin') continue;
```

此过滤影响所有下游统计：Overview、Timeline、ProjectStats、SessionList。

#### 4.5.1 Overview 结构

```json
{
  "totalSessions": 339,
  "claudeSessions": 53,
  "cursorSessions": 286,
  "totalToolCalls": 353,
  "callsByType": { "builtin": 0, "skill": 5, "mcp": 348 },
  "dateRange": {
    "start": "2026-03-16T08:02:33.302Z",
    "end": "2026-06-06T01:48:15.452Z"
  }
}
```

#### 4.5.2 Skill Stats 结构

```json
{
  "ranked": [
    { "name": "superpowers:subagent-driven-development", "count": 1 },
    { "name": "superpowers:writing-plans", "count": 1 }
  ],
  "neverUsed": ["apple-notes", "apple-reminders", ...],
  "totalAvailable": 109
}
```

#### 4.5.3 MCP Stats 结构

```json
{
  "ranked": [
    { "name": "playwright/browser_click", "count": 58 },
    { "name": "codegraph/codegraph_search", "count": 47 }
  ],
  "neverUsed": ["digital-ecosystem", "mempalace"],
  "totalAvailable": 7
}
```

#### 4.5.4 Timeline 结构

```json
[
  { "date": "2026-05-26", "skill": 0, "mcp": 10, "total": 10 },
  { "date": "2026-05-27", "skill": 2, "mcp": 15, "total": 17 }
]
```

#### 4.5.5 Session List 结构

```json
[
  {
    "sessionId": "b21d6f86-...",
    "source": "claude",
    "project": "claude_traffic_light",
    "cwd": "/Users/luoyu/WS/my/work/claude_traffic_light",
    "startTime": "2026-06-05T07:20:52.538Z",
    "toolCallCount": 5,
    "skillCount": 3,
    "mcpCount": 2,
    "matchedRules": ["superpowers:brainstorming"]
  }
]
```

---

## 5. API 设计

### 5.1 服务配置

| 配置项 | 值 |
|--------|-----|
| 端口 | `3456`（可通过 `PORT` 环境变量覆盖） |
| 框架 | Express 5 |
| 静态文件 | `web/` 目录 |
| 数据刷新 | 启动时自动扫描，支持 `POST /api/refresh` 热刷新 |

### 5.2 API 路由表

| 方法 | 路径 | 说明 | 参数 |
|------|------|------|------|
| GET | `/api/overview` | 全局概览 | — |
| GET | `/api/sessions` | 会话列表 | `page`, `limit`, `source=claude\|cursor`, `project` |
| GET | `/api/sessions/:id` | 会话详情（builtin 已过滤） | — |
| GET | `/api/stats/skills` | Skill 排行 | `top` (默认 10) |
| GET | `/api/stats/mcps` | MCP 排行 | `top` (默认 10) |
| GET | `/api/stats/rules` | Rule 排行 | `top` (默认 10) |
| GET | `/api/stats/timeline` | 时间线数据 | — |
| GET | `/api/stats/projects` | 项目统计 | — |
| POST | `/api/refresh` | 重新扫描数据 | — |

### 5.3 会话详情过滤

会话详情 API 返回的 `toolCalls` 已过滤掉 `type === 'builtin'` 的条目：

```javascript
res.json({
  ...
  toolCalls: session.toolCalls.filter(tc => tc.type !== 'builtin'),
  ...
});
```

---

## 6. 前端设计

### 6.1 技术栈

| 组件 | 技术 | 版本/来源 |
|------|------|-----------|
| HTML | 原生 HTML5 | — |
| CSS | 原生 CSS3 + CSS Variables | — |
| JS | 原生 ES6+ (async/await, fetch) | — |
| 图表 | Chart.js | CDN v4.4.7 |
| 构建 | 无需构建 | — |

### 6.2 页面布局

SPA 单页应用，通过顶部标签页切换三个视图：

```
┌─────────────────────────────────────────────────────────────┐
│ 📊 Claude & Cursor 统计分析  │ [概览] [排行榜] [会话] │ [🔄] │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│                    （标签页内容区域）                          │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### 6.3 概览标签

```
┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐
│ 339      │ │ 353      │ │ 109      │ │ 7        │
│ 总会话数  │ │ Skill/   │ │ 可用     │ │ MCP      │
│          │ │ MCP 调用  │ │ Skills   │ │ Servers  │
│ Claude:53│ │ Skill:5  │ │ 已用:1   │ │ 已用:5   │
│ Cursor:286│ │ MCP:348  │ │ 未用:108 │ │ 未用:2   │
└──────────┘ └──────────┘ └──────────┘ └──────────┘

┌──────────────┐ ┌────────────────────────────────────────┐
│ Skill/MCP    │ │ 每日调用趋势                            │
│ 分布饼图      │ │ (折线图: Skill绿线 + MCP黄线)            │
│              │ │                                        │
│   ╭───╮     │ │  ──── Skill                            │
│  │S│M│      │ │  ──── MCP                              │
│   ╰───╯     │ │                                        │
└──────────────┘ └────────────────────────────────────────┘

┌────────────────────────────────────────────────────────────┐
│ 项目调用排行 (横向柱状图, Top 10)                              │
└────────────────────────────────────────────────────────────┘
```

**图表配色**：

| 类别 | 颜色 | Hex |
|------|------|-----|
| Skill | 绿色 | `#34d399` |
| MCP | 黄色 | `#fbbf24` |
| Rule | 红色 | `#f87171` |
| 强调色 | 紫色 | `#7c6aef` |

### 6.4 排行榜标签

```
┌─────────────────┐
│ 数据源：[全部 ▾] │
└─────────────────┘

┌──────────────────┐ ┌──────────────────┐ ┌──────────────────┐
│ 🏆 Top 10 Skills │ │ 🏆 Top 10 MCPs   │ │ 🏆 Top 10 Rules  │
│                  │ │                  │ │                  │
│ ▓▓▓▓ skill-a  3  │ │ ▓▓▓▓ mcp/x   58 │ │ ▓▓▓▓ rule-a  20 │
│ ▓▓  skill-b   1  │ │ ▓▓▓  mcp/y   47 │ │ ▓▓   rule-b  20 │
│                  │ │                  │ │                  │
│ ❌ 从未使用       │ │ ❌ 从未使用       │ │ ❌ 从未触发       │
│ ❌ apple-notes   │ │ ❌ digital-eco.. │ │ ❌ code-analysis │
│ ❌ apple-remind..│ │ ❌ mempalace     │ │ ❌ lowcode-err.. │
│ ❌ architecture..│ │                  │ │ ❌ openwolf      │
│ ... (108 more)   │ │                  │ │                  │
└──────────────────┘ └──────────────────┘ └──────────────────┘
```

### 6.5 会话标签

```
┌───────────────────────┬──────────────────────────────────────┐
│ 🔍 搜索项目名...       │                                      │
│ [全部] [🟣 Claude] [🟢 Cursor] │                              │
│                       │  🟣 claude_traffic_light              │
│ 🟣 claude_statistical │  Source: claude | Branch: main        │
│   6月6日 09:28        │  Version: 2.1.163                     │
│   ✨ 0 | 🔌 0         │                                      │
│                       │  Tool 调用时间线（按时间降序）           │
│ 🟣 claude_traffic_light│                                      │
│   6月5日 23:40        │  15:16:21  ✨ Skill                   │
│   ✨ 3 | 🔌 2         │    superpowers:brainstorming          │
│                       │    [查看参数 ▾]                        │
│ 🟢 build              │                                      │
│   5月28日 16:46       │  15:10:05  🔌 mcp__playwright__..     │
│   ✨ 0 | 🔌 5         │    playwright/browser_click            │
│                       │    [查看参数 ▾]                        │
│ [◀] [1] [2] [3] [▶]  │                                      │
│                       │  📐 触发的 Rules                       │
│                       │  [team-java-backend-standards (命中 5)] │
└───────────────────────┴──────────────────────────────────────┘
```

**会话列表项信息**：
- 🟣 / 🟢 图标区分 Claude / Cursor
- 日期时间
- 项目名
- `✨ x skills | 🔌 y mcps`（不含 builtin）

**会话详情时间线**：
- 按时间降序排列
- 每条显示：[时间] [类型图标] 工具名
- 点击「查看参数」展开 input JSON
- 底部显示匹配到的 Rules

---

## 7. 会话 Hook 设计

### 7.1 触发时机

Claude Code 会话结束时（`Stop` hook），自动执行 `hooks/session-report.sh`。

### 7.2 注册方式

在 `~/.claude/settings.json` 中添加：

```json
{
  "hooks": {
    "Stop": [{
      "type": "command",
      "command": "bash /Users/luoyu/WS/my/work/claude_statistical_tools/hooks/session-report.sh"
    }]
  }
}
```

### 7.3 执行流程

```
Hook 触发
  → 查找最新 JSONL 文件（~/.claude/projects/ 下最近修改的）
  → Node.js 解析：提取 skill/mcp 调用（屏蔽 builtin）
  → 终端输出彩色报告
  → 写入 Markdown 文件到 ~/.claude/session-reports/
```

### 7.4 终端输出格式

```
╔══════════════════════════════════════════════╗
║  📋 Session Tool Usage Report                ║
╠══════════════════════════════════════════════╣
║  Project: claude_traffic_light               ║
║  Duration: 45min  |  Calls: 7                ║
╠══════════════════════════════════════════════╣
║  ✨ Skills: brainstorming (1x), writing-plans (1x)
║  🔌 MCPs: codegraph_search (3x), playwright/click (2x)
╚══════════════════════════════════════════════╝
```

### 7.5 Markdown 文件格式

```markdown
# 📋 Session Tool Usage Report

- **Project**: claude_traffic_light
- **Duration**: 45min
- **Total Calls**: 7
- **Start**: 2026-06-05T07:20:52.538Z
- **End**: 2026-06-05T08:05:30.123Z

## ✨ Skills

- `superpowers:brainstorming`: 1x
- `superpowers:writing-plans`: 1x

## 🔌 MCP Tools

- `mcp__codegraph__codegraph_search`: 3x
- `mcp__playwright__browser_click`: 2x
```

---

## 8. 目录结构

```
claude_statistical_tools/
├── package.json                          # 项目配置 (express, glob)
├── README.md                             # 使用说明
├── docs/
│   └── DESIGN.md                         # 本设计文档
├── src/
│   ├── parsers/
│   │   ├── claude-parser.js              # Claude JSONL 解析器
│   │   └── cursor-parser.js              # Cursor JSONL 解析器
│   ├── scanner.js                        # 环境 Scanner (skills/mcps/rules)
│   ├── rule-matcher.js                   # Rule 内容匹配引擎
│   ├── aggregator.js                     # 数据聚合器 (Top10/未使用/时间线)
│   └── api.js                            # Express API 服务 (:3456)
├── web/
│   ├── index.html                        # SPA 主页面 (3 个标签页)
│   ├── style.css                         # 暗色主题样式
│   └── app.js                            # 前端逻辑 + Chart.js 图表
├── hooks/
│   └── session-report.sh                 # 会话结束 Hook 脚本
└── data/
    └── .gitkeep                          # 缓存目录占位
```

---

## 9. 数据统计示例

### 9.1 总体概览

| 指标 | 值 |
|------|-----|
| 总会话数 | 339 |
| Claude 会话 | 53 |
| Cursor 会话 | 286 |
| Skill/MCP 调用总数 | 353 |
| Skill 调用 | 5 |
| MCP 调用 | 348 |
| 可用 Skills | 109 |
| 可用 MCP Servers | 7 |
| 可用 Rules | 12 |
| 日期范围 | 2026-03-16 ~ 2026-06-06 |

### 9.2 Top 5 MCP 工具

| 排名 | MCP 工具 | 调用次数 |
|------|----------|----------|
| 1 | playwright/browser_click | 58 |
| 2 | codegraph/codegraph_search | 47 |
| 3 | gitnexus/impact | 40 |
| 4 | playwright/browser_snapshot | 27 |
| 5 | codegraph/codegraph_context | 26 |

### 9.3 已使用 Skills

| Skill | 调用次数 |
|-------|----------|
| superpowers:subagent-driven-development | 1 |
| superpowers:writing-plans | 1 |
| superpowers:brainstorming | 1 |
| claude-code | 1 |
| update-config | 1 |

### 9.4 已触发 Rules

| Rule | 命中会话数 |
|------|-----------|
| java-naming-conventions | 20 |
| team-java-backend-standards | 20 |
| global-code-generation | 10 |

### 9.5 从未使用

| 类别 | 未使用项 |
|------|----------|
| **Skills** | 108 / 109（99.1% 未使用） |
| **MCP Servers** | digital-ecosystem, mempalace |
| **Rules** | code-analysis, lowcode-error-rule, openwolf |

---

## 10. 使用方式

```bash
# 安装依赖
npm install

# 启动服务
npm start

# 浏览器打开
open http://localhost:3456

# 手动测试 Hook
SESSION_FILE=~/.claude/projects/-xxx/yyy.jsonl bash hooks/session-report.sh
```
