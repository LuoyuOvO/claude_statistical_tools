/**
 * Claude & Cursor 统计分析 — SPA 前端逻辑
 *
 * @author Luoyu
 * @date 2026-06-06
 */

const API_BASE = '';  // 同源，无需前缀

// ---- 全局状态 ----
let overviewData = null;
let charts = {};

// ---- 工具函数 ----

async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function formatNumber(n) {
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return String(n);
}

function formatDate(isoStr) {
  if (!isoStr) return 'N/A';
  const d = new Date(isoStr);
  return d.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatTime(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function getToolIcon(type) {
  switch (type) {
    case 'skill': return '✨';
    case 'mcp': return '🔌';
    default: return '🔧';
  }
}

// ---- 标签页切换 ----

document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    // 切换标签按钮
    document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    // 切换内容
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
  });
});

// ---- 概览页 ----

async function loadOverview() {
  const data = await fetchJSON('/api/overview');
  overviewData = data;

  document.getElementById('total-sessions').textContent = formatNumber(data.totalSessions);
  document.getElementById('sessions-detail').textContent =
    `🟣 Claude: ${data.claudeSessions} | 🟢 Cursor: ${data.cursorSessions}`;

  document.getElementById('total-calls').textContent = formatNumber(data.totalToolCalls);
  document.getElementById('calls-detail').textContent =
    `✨ Skill: ${data.callsByType.skill} | 🔌 MCP: ${data.callsByType.mcp}`;

  // 加载 skills 和 mcps 数量
  const [skillData, mcpData] = await Promise.all([
    fetchJSON('/api/stats/skills?top=1'),
    fetchJSON('/api/stats/mcps?top=1'),
  ]);
  document.getElementById('total-skills').textContent = skillData.totalAvailable;
  document.getElementById('skills-detail').textContent = `已使用: ${skillData.top.length} | 未使用: ${skillData.neverUsed.length}`;
  document.getElementById('total-mcps').textContent = mcpData.totalAvailable;
  document.getElementById('mcps-detail').textContent = `已使用: ${mcpData.top.length} | 未使用: ${mcpData.neverUsed.length}`;

  document.getElementById('data-status').textContent = `${data.totalSessions} 会话`;

  // 饼图 — 工具类别分布
  renderPieChart(data.callsByType);

  // 时间线
  loadTimeline();

  // 项目排行
  loadProjectStats();
}

function renderPieChart(byType) {
  if (charts.pie) charts.pie.destroy();
  const ctx = document.getElementById('chart-type-pie').getContext('2d');
  charts.pie = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: ['Skill', 'MCP'],
      datasets: [{
        data: [byType.skill, byType.mcp],
        backgroundColor: ['#34d399', '#fbbf24'],
        borderWidth: 0,
      }]
    },
    options: {
      responsive: true,
      plugins: {
        legend: { position: 'bottom', labels: { color: '#8b8fa3', font: { size: 12 } } }
      }
    }
  });
}

async function loadTimeline() {
  const data = await fetchJSON('/api/stats/timeline');
  if (charts.timeline) charts.timeline.destroy();

  const labels = data.map(d => d.date);
  const ctx = document.getElementById('chart-timeline').getContext('2d');
  charts.timeline = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        { label: 'Skill', data: data.map(d => d.skill), borderColor: '#34d399', backgroundColor: 'rgba(52,211,153,0.1)', fill: true, tension: 0.3 },
        { label: 'MCP', data: data.map(d => d.mcp), borderColor: '#fbbf24', backgroundColor: 'rgba(251,191,36,0.1)', fill: true, tension: 0.3 },
      ]
    },
    options: {
      responsive: true,
      scales: {
        x: { ticks: { color: '#8b8fa3', maxRotation: 45 }, grid: { color: '#2d3148' } },
        y: { ticks: { color: '#8b8fa3' }, grid: { color: '#2d3148' } },
      },
      plugins: { legend: { labels: { color: '#8b8fa3' } } }
    }
  });
}

async function loadProjectStats() {
  const data = await fetchJSON('/api/stats/projects');
  const top10 = data.slice(0, 10);
  if (charts.projects) charts.projects.destroy();

  const ctx = document.getElementById('chart-projects').getContext('2d');
  charts.projects = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: top10.map(d => d.project),
      datasets: [{
        label: '调用次数',
        data: top10.map(d => d.calls),
        backgroundColor: '#7c6aef',
        borderRadius: 4,
      }]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      scales: {
        x: { ticks: { color: '#8b8fa3' }, grid: { color: '#2d3148' } },
        y: { ticks: { color: '#8b8fa3' }, grid: { display: false } },
      },
      plugins: { legend: { display: false } }
    }
  });
}

// ---- 排行榜页 ----

async function loadRanking() {
  const [skillData, mcpData, ruleData] = await Promise.all([
    fetchJSON('/api/stats/skills?top=10'),
    fetchJSON('/api/stats/mcps?top=10'),
    fetchJSON('/api/stats/rules?top=10'),
  ]);

  // Top 10 柱状图
  renderBarChart('chart-top-skills', 'Skills', skillData.top, '#34d399');
  renderBarChart('chart-top-mcps', 'MCPs', mcpData.top, '#fbbf24');
  renderBarChart('chart-top-rules', 'Rules', ruleData.top, '#f87171');

  // 从未使用列表
  renderUnusedList('unused-skills', skillData.neverUsed);
  renderUnusedList('unused-mcps', mcpData.neverUsed);
  renderUnusedList('unused-rules', ruleData.neverUsed);
}

function renderBarChart(canvasId, label, data, color) {
  if (charts[canvasId]) charts[canvasId].destroy();
  const ctx = document.getElementById(canvasId).getContext('2d');
  charts[canvasId] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: data.map(d => d.name.length > 20 ? d.name.slice(0, 20) + '...' : d.name),
      datasets: [{
        label,
        data: data.map(d => d.count),
        backgroundColor: color,
        borderRadius: 4,
      }]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: { ticks: { color: '#8b8fa3' }, grid: { color: '#2d3148' } },
        y: { ticks: { color: '#8b8fa3', font: { size: 11 } }, grid: { display: false } },
      },
      plugins: { legend: { display: false } }
    }
  });
}

function renderUnusedList(elementId, items) {
  const el = document.getElementById(elementId);
  if (items.length === 0) {
    el.innerHTML = '<li style="color: var(--green);">✅ 全部已使用</li>';
    return;
  }
  el.innerHTML = items.map(name => `<li>❌ ${name}</li>`).join('');
}

// ---- 会话页 ----

let currentPage = 1;
let currentSource = 'all';
let currentSearch = '';

async function loadSessions(page = 1) {
  currentPage = page;
  let url = `/api/sessions?page=${page}&limit=20`;
  if (currentSource !== 'all') url += `&source=${currentSource}`;
  if (currentSearch) url += `&project=${encodeURIComponent(currentSearch)}`;

  const data = await fetchJSON(url);
  renderSessionList(data.data);
  renderPagination(data.total, data.page, data.limit);
}

function renderSessionList(sessions) {
  const el = document.getElementById('session-list');
  el.innerHTML = sessions.map(s => `
    <li class="session-item" data-id="${s.sessionId}">
      <div class="si-header">
        <span class="si-icon">${s.source === 'claude' ? '🟣' : '🟢'}</span>
        <span class="si-date">${formatDate(s.startTime)}</span>
      </div>
      <div class="si-project">${s.project}</div>
      <div class="si-stats">✨ ${s.skillCount} skills | 🔌 ${s.mcpCount} mcps</div>
    </li>
  `).join('');

  // 绑定点击事件
  el.querySelectorAll('.session-item').forEach(item => {
    item.addEventListener('click', () => {
      el.querySelectorAll('.session-item').forEach(i => i.classList.remove('active'));
      item.classList.add('active');
      loadSessionDetail(item.dataset.id);
    });
  });
}

function renderPagination(total, current, limit) {
  const totalPages = Math.ceil(total / limit);
  const el = document.getElementById('pagination');
  let html = '';
  html += `<button class="page-btn" onclick="loadSessions(${current - 1})" ${current <= 1 ? 'disabled' : ''}>◀</button>`;
  for (let i = Math.max(1, current - 2); i <= Math.min(totalPages, current + 2); i++) {
    html += `<button class="page-btn ${i === current ? 'active' : ''}" onclick="loadSessions(${i})">${i}</button>`;
  }
  html += `<button class="page-btn" onclick="loadSessions(${current + 1})" ${current >= totalPages ? 'disabled' : ''}>▶</button>`;
  el.innerHTML = html;
}

async function loadSessionDetail(sessionId) {
  const detail = document.getElementById('session-detail');
  detail.innerHTML = '<div class="empty-state">加载中...</div>';

  try {
    const data = await fetchJSON(`/api/sessions/${encodeURIComponent(sessionId)}`);

    let html = '<div class="detail-header">';
    html += `<h2>${data.source === 'claude' ? '🟣' : '🟢'} ${data.meta.project}</h2>`;
    html += '<div class="detail-meta">';
    html += `<span>Source: ${data.source}</span>`;
    html += `<span>Project: ${data.meta.project}</span>`;
    if (data.meta.gitBranch) html += `<span>Branch: ${data.meta.gitBranch}</span>`;
    if (data.meta.version) html += `<span>Version: ${data.meta.version}</span>`;
    if (data.meta.startTime) html += `<span>Start: ${formatDate(data.meta.startTime)}</span>`;
    html += `<span>Tool Calls: ${data.toolCalls.length}</span>`;
    html += '</div></div>';

    // Tool 调用时间线
    html += '<h3 style="font-size:14px;margin-bottom:12px;color:var(--text2);">Tool 调用时间线（按时间降序）</h3>';
    html += '<ul class="tool-timeline">';
    for (const tc of data.toolCalls) {
      const icon = getToolIcon(tc.type);
      const timeStr = tc.timestamp ? formatTime(tc.timestamp) : `#${tc.order}`;
      const inputJson = JSON.stringify(tc.input, null, 2);
      const inputId = `input-${tc.order}-${Math.random().toString(36).slice(2, 6)}`;

      html += `
        <li class="tool-item">
          <span class="tool-time">${timeStr}</span>
          <div class="tool-icon ${tc.type}">${icon}</div>
          <div class="tool-info">
            <div class="tool-name">${tc.name === 'Skill' ? '✨ ' + tc.skillName : tc.name}</div>
            <div class="tool-detail">${tc.detail}</div>
            <button class="expand-btn" onclick="document.getElementById('${inputId}').classList.toggle('show')">查看参数 ▾</button>
            <pre class="tool-input" id="${inputId}">${escapeHtml(inputJson)}</pre>
          </div>
        </li>`;
    }
    html += '</ul>';

    // 匹配到的 Rules
    if (data.matchedRules && data.matchedRules.length > 0) {
      html += '<div class="rules-section">';
      html += '<h3>📐 触发的 Rules</h3>';
      html += '<div class="rules-list">';
      for (const r of data.matchedRules) {
        html += `<span class="rule-tag">${r.ruleName} (命中 ${r.hits} 关键词)</span>`;
      }
      html += '</div></div>';
    }

    detail.innerHTML = html;
  } catch (err) {
    detail.innerHTML = `<div class="empty-state">加载失败: ${err.message}</div>`;
  }
}

function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ---- 事件绑定 ----

// 搜索
document.getElementById('session-search').addEventListener('input', (e) => {
  currentSearch = e.target.value;
  loadSessions(1);
});

// 来源过滤
document.querySelectorAll('.filter-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    currentSource = btn.dataset.source;
    loadSessions(1);
  });
});

// 刷新
document.getElementById('btn-refresh').addEventListener('click', async () => {
  const btn = document.getElementById('btn-refresh');
  btn.textContent = '⏳ 刷新中...';
  btn.disabled = true;
  try {
    await fetchJSON('/api/refresh');
    await init();
  } catch (err) {
    alert('刷新失败: ' + err.message);
  }
  btn.textContent = '🔄 刷新';
  btn.disabled = false;
});

// ---- 初始化 ----

async function init() {
  try {
    await loadOverview();
    await loadRanking();
    await loadSessions(1);
  } catch (err) {
    console.error('初始化失败:', err);
  }
}

init();
