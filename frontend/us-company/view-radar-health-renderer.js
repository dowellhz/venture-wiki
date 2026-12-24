(function initWikiUsCompanyViewRadarHealthRenderer(global) {
  const shared = global.WikiUsCompanyViewShared || (typeof require !== "undefined" ? require("./view-shared.js") : {});
  const { formatShortDate } = shared;

  function renderDiscoveryObservability(metrics, health, sourceHealth, queryLedger, escapeHtml) {
    const sourceFailures = sourceHealth.filter((item) => item.active !== false && Number(item.consecutiveFailures || 0) > 0);
    const queryRuns = queryLedger.reduce((sum, item) => sum + Number(item.runCount || 0), 0);
    const queryEvents = queryLedger.reduce((sum, item) => sum + Number(item.newEventCount || 0), 0);
    return `
      <details class="panel radar-secondary-panel"${health.alerts?.some(item => item.code?.endsWith("_company_publications")) ? " open" : ""}>
        <summary class="panel-head">
          <h3>发现漏斗与健康状态</h3>
          <span class="count-pill">${escapeHtml(String(metrics.total || 0))}</span>
        </summary>
        <div class="radar-status-grid">
          <div><span>健康状态</span><strong>${escapeHtml(health.status === "critical" ? "严重" : health.status === "warning" ? "警告" : "正常")}</strong></div>
          <div><span>待抽取</span><strong>${escapeHtml(String(metrics.discovered || 0))}</strong></div>
          <div><span>已解析</span><strong>${escapeHtml(String(metrics.extracted || 0))}</strong></div>
          <div><span>已排除</span><strong>${escapeHtml(String(metrics.rejected || 0))}</strong></div>
          <div><span>处理失败</span><strong>${escapeHtml(String(metrics.failed || 0))}</strong></div>
          ${metrics.publications ? `<div><span>今日新增公司</span><strong>${escapeHtml(String(metrics.publications.today))}</strong></div>
          <div><span>昨日新增公司</span><strong>${escapeHtml(String(metrics.publications.yesterday))}</strong></div>
          <div><span>近 24 小时新增公司</span><strong>${escapeHtml(String(metrics.publications.last24h))}</strong></div>` : ""}
          <div><span>24 小时新增事件</span><strong>${escapeHtml(String(metrics.newLast24h || 0))}</strong></div>
          <div><span>查询新增率</span><strong>${escapeHtml(queryRuns ? `${Math.round(queryEvents / queryRuns * 100) / 100}/次` : "-")}</strong></div>
          <div><span>来源异常</span><strong>${escapeHtml(String(sourceFailures.length))}</strong></div>
        </div>
        ${renderDiscoveryHealthAlerts(health.alerts, escapeHtml)}
        ${renderSourceHealth(sourceHealth, escapeHtml)}
      </details>
    `;
  }

  function renderDiscoveryHealthAlerts(alerts, escapeHtml) {
    const items = Array.isArray(alerts) ? alerts : [];
    if (!items.length) return "";
    return `<div class="empty">${items.map((alert) => escapeHtml(alert.message || "海外雷达发现链路异常")).join("<br>")}</div>`;
  }

  function renderSourceHealth(items, escapeHtml) {
    if (!items.length) return `<div class="empty">运行新版发现流程后显示来源健康记录。</div>`;
    return `
      <div class="us-source-result-grid">
        ${items.map((item) => {
          const runCount = Number(item.runCount || 0);
          const successRate = runCount ? Math.round(Number(item.successCount || 0) / runCount * 100) : 0;
          return `
            <article class="us-source-result ${item.active === false ? "ok" : item.consecutiveFailures ? "failed" : "ok"}">
              <div><strong>${escapeHtml(item.sourceId || "-")}</strong><span>${escapeHtml(item.active === false ? "已停用直连" : `${successRate}% 成功`)}</span></div>
              <p>${escapeHtml(`累计抓取 ${item.fetchedCount || 0} · 新事件 ${item.newEventCount || 0}`)}</p>
              ${item.lastError ? `<p>${escapeHtml(`最近错误 ${item.lastError}`)}</p>` : ""}
              ${item.nextRetryAt ? `<p>${escapeHtml(`下次重试 ${formatShortDate(item.nextRetryAt)}`)}</p>` : ""}
            </article>
          `;
        }).join("")}
      </div>
    `;
  }

  const api = { renderDiscoveryObservability, renderSourceHealth };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyViewRadarHealthRenderer = api;
})(typeof window !== "undefined" ? window : globalThis);
