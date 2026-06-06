# Claude & Cursor 统计分析工具

统计分析 Claude Code 和 Cursor IDE 会话中 **Skill**、**MCP**、**Rule** 的使用情况。

## 功能

- **📊 概览仪表盘**：总会话数、总调用数、工具类别分布、每日趋势、项目排行
- **🏆 排行榜**：Top 10 高频 / 从未使用的 Skill、MCP、Rule
- **💬 会话浏览器**：按时间降序查看每次会话的工具调用详情
- **📋 会话报告**：每次 Claude Code 会话结束后自动输出终端摘要 + 写入 Markdown 文件

## 快速开始

```bash
# 安装依赖
npm install

# 启动服务
npm start

# 浏览器打开
open http://localhost:3456
```

## 项目结构

```
├── src/
│   ├── parsers/
│   │   ├── claude-parser.js    # Claude Code JSONL 解析
│   │   └── cursor-parser.js    # Cursor Agent JSONL 解析
│   ├── scanner.js              # 扫描可用 skills/mcps/rules
│   ├── rule-matcher.js         # Rule 内容匹配引擎
│   ├── aggregator.js           # 数据聚合与统计
│   └── api.js                  # Express API 服务（端口 3456）
├── web/
│   ├── index.html              # SPA 主页面
│   ├── style.css               # 暗色主题样式
│   └── app.js                  # 前端逻辑 + Chart.js 图表
├── hooks/
│   └── session-report.sh       # 会话结束 hook
└── data/                       # 缓存目录
```

## API 路由

| 路由 | 说明 |
|------|------|
| `GET /api/overview` | 全局概览 |
| `GET /api/sessions?page=1&limit=20&source=claude` | 会话列表 |
| `GET /api/sessions/:id` | 会话详情 |
| `GET /api/stats/skills?top=10` | Skill 排行 |
| `GET /api/stats/mcps?top=10` | MCP 排行 |
| `GET /api/stats/rules?top=10` | Rule 排行 |
| `GET /api/stats/timeline` | 时间线数据 |
| `GET /api/stats/projects` | 项目统计 |
| `POST /api/refresh` | 重新扫描数据 |

## 会话 Hook 配置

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

每次 Claude Code 会话结束时会自动输出报告并保存到 `~/.claude/session-reports/`。

## 数据源

| 数据源 | 位置 |
|--------|------|
| Claude 会话 | `~/.claude/projects/**/*.jsonl` |
| Cursor 会话 | `~/.cursor/projects/*/agent-transcripts/**/*.jsonl` |
| Skills | `~/.claude/skills/` + `~/.cursor/skills/` |
| Rules | `~/.claude/rules/*.md` + `~/.cursor/rules/*.mdc` |
| MCP 配置 | `~/.claude/.mcp.json` + `~/.cursor/mcp.json` |
