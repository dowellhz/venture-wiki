(function initWikiUsCompanyViewRadarRenderer(global) {
  const shared = global.WikiUsCompanyViewShared || (typeof require !== "undefined" ? require("./view-shared.js") : {});
  const candidateModel = global.WikiUsCompanyViewRadarCandidateModel || (typeof require !== "undefined" ? require("./view-radar-candidate-model.js") : {});
  const candidateRenderer = global.WikiUsCompanyViewRadarCandidateRenderer || (typeof require !== "undefined" ? require("./view-radar-candidate-renderer.js") : {});
  const configRenderer = global.WikiUsCompanyViewRadarConfigRenderer || (typeof require !== "undefined" ? require("./view-radar-config-renderer.js") : {});
  const healthRenderer = global.WikiUsCompanyViewRadarHealthRenderer || (typeof require !== "undefined" ? require("./view-radar-health-renderer.js") : {});
  const { buildRadarCandidateMetrics, filterBySearch, filterRadarCandidates } = candidateModel;
  const { renderCandidates } = candidateRenderer;
  const { renderConfigForm } = configRenderer;
  const { renderDiscoveryObservability, renderSourceHealth } = healthRenderer;
  const { shortUrl } = shared;
function renderUsCompanyRadarView({
  $,
  status,
  actionResult,
  radarFilter = "active",
  radarSearch = "",
  escapeHtml,
  formatAuditTime
}) {
  const root = $("#usCompanyRadarView");
  if (!root) return;
  const config = status?.config || {};
  const candidates = Array.isArray(status?.candidates) ? status.candidates : [];
  const runs = Array.isArray(status?.runs) ? status.runs : [];
  const latestRun = status?.latestRun || runs[0] || null;
  const candidateMetrics = buildRadarCandidateMetrics(candidates, latestRun);
  const filteredCandidates = filterBySearch(filterRadarCandidates(candidates, radarFilter, latestRun), radarSearch);
  const sourceResults = Array.isArray(status?.sourceResults) ? status.sourceResults : [];
  const metrics = status?.metrics || {};
  const chinaMetrics = metrics.chinaCompanyClassification || {};
  const blockingReasons = metrics.blockingReasons || {};
  const discoveryMetrics = status?.discoveryMetrics || {};
  const discoveryHealth = status?.discoveryHealth || {};
  const discoverySourceHealth = Array.isArray(status?.discoverySourceHealth) ? status.discoverySourceHealth : [];
  const discoveryQueryLedger = Array.isArray(status?.discoveryQueryLedger) ? status.discoveryQueryLedger : [];
  root.innerHTML = `
    <div class="radar-layout">
      <section class="panel radar-control-panel">
        <div class="panel-head">
          <h3>US 公司目录</h3>
          <span class="count-pill">${escapeHtml(config.enabled === "1" ? "自动发现已启用" : "自动发现未启用")}</span>
        </div>
        <div class="radar-status-grid">
          <div><span>候选</span><strong>${escapeHtml(String(metrics.totalCandidates || candidates.length || 0))}</strong></div>
          <div><span>入库</span><strong>${escapeHtml(String(metrics.generatedCompanies || metrics.published || 0))}</strong></div>
          <div><span>已忽略</span><strong>${escapeHtml(String(metrics.archived || 0))}</strong></div>
          <div><span>定位待补</span><strong>${escapeHtml(String(blockingReasons.positioning || 0))}</strong></div>
          <div><span>融资待补</span><strong>${escapeHtml(String(blockingReasons.funding || 0))}</strong></div>
          <div><span>来源待补</span><strong>${escapeHtml(String(blockingReasons.sources || 0))}</strong></div>
          <div><span>补证重试耗尽</span><strong>${escapeHtml(String(blockingReasons.retryExhausted || 0))}</strong></div>
          <div><span>发布重试耗尽</span><strong>${escapeHtml(String(metrics.publishRetryExhausted || 0))}</strong></div>
          <div><span>中国公司归档</span><strong>${escapeHtml(String(chinaMetrics.archived || 0))}</strong></div>
          <div><span>分类复核准确率</span><strong>${escapeHtml(chinaMetrics.accuracy === null || chinaMetrics.accuracy === undefined ? "待复核" : `${Math.round(chinaMetrics.accuracy * 100)}% (${chinaMetrics.reviewed || 0})`)}</strong></div>
          <div><span>最近发现</span><strong>${escapeHtml(status?.latestRun?.finishedAt ? formatAuditTime(status.latestRun.finishedAt) : "暂无")}</strong></div>
        </div>
        ${renderThroughput(metrics.throughput, escapeHtml, formatAuditTime)}
        ${renderManualCompanyForm(escapeHtml)}
        ${renderConfigForm(config, escapeHtml)}
        ${renderSearchTestForm(actionResult?.searchTest?.query || "", escapeHtml)}
        <div class="model-actions radar-actions">
          <button class="primary-button" type="button" data-us-radar-save>保存配置</button>
          <button class="ghost-button" type="button" data-us-radar-action="scan">发现新公司</button>
          <button class="ghost-button" type="button" data-us-radar-action="reconcile-ingest-jobs">同步入库状态</button>
          <button class="ghost-button" type="button" data-us-radar-action="${config.enabled === "1" ? "stop" : "start"}">${config.enabled === "1" ? "停止自动发现" : "启用自动发现"}</button>
          <button class="ghost-button" type="button" data-us-radar-refresh>刷新</button>
        </div>
        ${renderActionResult(actionResult, escapeHtml)}
      </section>

      ${renderDiscoveryObservability(discoveryMetrics, discoveryHealth, discoverySourceHealth, discoveryQueryLedger, escapeHtml)}

      <details class="panel radar-secondary-panel">
        <summary class="panel-head">
          <h3>来源状态</h3>
          <span class="count-pill">${escapeHtml(String(sourceResults.length))}</span>
        </summary>
        ${renderSourceResults(sourceResults, escapeHtml)}
      </details>

      <section class="panel">
        <div class="panel-head">
          <h3>US 公司</h3>
          <span class="count-pill">${escapeHtml(String(filteredCandidates.length))}</span>
        </div>
        ${renderRadarSearch(radarSearch, escapeHtml)}
        ${renderRadarCandidateFilters(radarFilter, candidateMetrics, candidates.length, escapeHtml)}
        ${renderCandidates(filteredCandidates, escapeHtml, formatAuditTime, candidates.length)}
      </section>

      <details class="panel radar-secondary-panel">
        <summary class="panel-head">
          <h3>发现记录</h3>
          <span class="count-pill">${escapeHtml(String(runs.length))}</span>
        </summary>
        ${renderRuns(runs, escapeHtml, formatAuditTime)}
      </details>
    </div>
  `;
}

function renderThroughput(metrics, escapeHtml, formatAuditTime) {
  if (!metrics) return "";
  const counts = [
    ["近 7 天首次发现", metrics.discovered7d], ["近 7 天发布", metrics.published7d],
    ["近 7 天归档", metrics.archived7d], ["当前可发布", metrics.ready],
    ["等待新证据", metrics.waitingEvidence],
    ["最早待补证候选", metrics.oldestWaitingEvidenceAt ? formatAuditTime(metrics.oldestWaitingEvidenceAt) : "—"]
  ];
  return `<div class="radar-status-grid">${counts.map(([label, value]) =>
    `<div><span>${label}</span><strong>${escapeHtml(String(value))}</strong></div>`
  ).join("")}</div>`;
}

function renderManualCompanyForm() {
  return `
    <div class="us-radar-manual-form">
      <label class="us-radar-manual-input">手动添加公司
        <input id="usRadarManualCompanyInput" type="text" value="" placeholder="Company name, e.g. Anthropic" autocomplete="off" />
      </label>
      <button class="ghost-button" type="button" data-us-radar-add-company>添加并处理</button>
    </div>
  `;
}

function renderSearchTestForm(value, escapeHtml) {
  return `
    <div class="us-radar-manual-form us-radar-search-test-form">
      <label class="us-radar-manual-input">搜索测试
        <input id="usRadarSearchTestInput" type="text" value="${escapeHtml(value || "")}" placeholder="Omen AI Series A data centers" autocomplete="off" />
      </label>
      <button class="ghost-button" type="button" data-us-radar-search-test>测试搜索</button>
    </div>
  `;
}

function renderRadarSearch(value, escapeHtml) {
  return `
    <label class="us-search-box">搜索候选
      <input type="search" value="${escapeHtml(value || "")}" placeholder="公司、官网、投资方、来源" data-us-radar-search autocomplete="off" />
    </label>
  `;
}

function renderSourceResults(results = [], escapeHtml) {
  const list = Array.isArray(results) ? results : [];
  if (!list.length) return `<div class="empty">暂无来源状态。点击“发现新公司”后会显示每个来源的抓取结果。</div>`;
  return `
    <div class="us-source-result-grid">
      ${list.map((item) => `
        <article class="us-source-result ${item.ok ? "ok" : "failed"}">
          <div>
            <strong>${escapeHtml(item.label || item.id || "-")}</strong>
            <span>${escapeHtml(item.ok ? "正常" : "失败")}</span>
          </div>
          <p>${escapeHtml([item.type, item.sourceStrength].filter(Boolean).join(" · ") || "来源")}</p>
          ${item.url ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">${escapeHtml(shortUrl(item.url))}</a>` : ""}
          ${item.ok ? `
            <p>${escapeHtml(`抓取 ${item.fetched ?? 0} 条 · 候选 ${item.candidates ?? 0} 条`)}</p>
          ` : `
            <p>${escapeHtml(item.error || "来源抓取失败")}</p>
          `}
        </article>
      `).join("")}
    </div>
  `;
}

function renderRadarCandidateFilters(current, metrics, total, escapeHtml) {
  const options = [
    ["active", "需处理", metrics.active],
    ["latest", "本轮", metrics.latest],
    ["all", "全部", total],
    ["discovered", "新发现", metrics.discovered],
    ["enriched", "待补资料", metrics.enriched],
    ["ready", "可入库", metrics.ready],
    ["ingesting", "入库中", metrics.ingesting],
    ["published", "已生成", metrics.published],
    ["linked", "已链接", metrics.linked],
    ["archived", "已忽略", metrics.archived],
    ["failed", "失败", metrics.failed]
  ];
  return `
    <div class="segmented-control us-radar-filter" aria-label="US 设置候选筛选">
      ${options.map(([value, label, count]) => `
        <button type="button" class="${String(current || "active") === value ? "active" : ""}" data-us-radar-filter="${escapeHtml(value)}">${escapeHtml(label)} <span>${escapeHtml(String(count || 0))}</span></button>
      `).join("")}
    </div>
  `;
}

function renderRuns(runs, escapeHtml, formatAuditTime) {
  if (!runs.length) return `<div class="empty">暂无运行记录</div>`;
  return `
    <div class="radar-run-list">
      ${runs.slice(0, 20).map((run) => renderRunItem(run, escapeHtml, formatAuditTime)).join("")}
    </div>
  `;
}

function renderRunItem(run = {}, escapeHtml, formatAuditTime) {
  const sourceSummary = normalizeRunSourceSummary(run);
  return `
    <div class="radar-run-item">
      <strong>${escapeHtml(formatAuditTime(run.finishedAt || run.startedAt))}</strong>
      <span>${escapeHtml(run.reason || "manual")}</span>
      <span>发现 ${escapeHtml(String(run.found ?? "-"))}</span>
      <span>保留窗口 ${escapeHtml(String(run.stored ?? "-"))}</span>
      <span>窗口内已整理 ${escapeHtml(String(run.enriched ?? 0))}</span>
      <span>来源 ${escapeHtml(String(sourceSummary.ok))}/${escapeHtml(String(sourceSummary.total))}</span>
      ${sourceSummary.failed ? `<span class="danger-text">失败 ${escapeHtml(String(sourceSummary.failed))}</span>` : ""}
      <span>抓取 ${escapeHtml(String(sourceSummary.fetched))}</span>
    </div>
  `;
}

function normalizeRunSourceSummary(run = {}) {
  if (run.sourceSummary && typeof run.sourceSummary === "object") {
    return {
      total: Number(run.sourceSummary.total) || 0,
      ok: Number(run.sourceSummary.ok) || 0,
      failed: Number(run.sourceSummary.failed) || 0,
      fetched: Number(run.sourceSummary.fetched) || 0,
      candidates: Number(run.sourceSummary.candidates) || 0
    };
  }
  const results = Array.isArray(run.sourceResults) ? run.sourceResults : [];
  return {
    total: results.length,
    ok: results.filter((item) => item.ok).length,
    failed: results.filter((item) => !item.ok).length,
    fetched: results.reduce((sum, item) => sum + (Number(item.fetched) || 0), 0),
    candidates: results.reduce((sum, item) => sum + (Number(item.candidates) || 0), 0)
  };
}

function renderActionResult(result, escapeHtml) {
  if (!result) return "";
  if (result.pending) return `<p class="muted">正在执行...</p>`;
  if (result.ok) return `
    <p class="success-text">${escapeHtml(result.message || "操作完成")}</p>
    ${renderSearchTestResult(result.searchTest, escapeHtml)}
  `;
  return `<p class="danger-text">${escapeHtml(result.error || "操作失败")}</p>`;
}

function renderSearchTestResult(searchTest, escapeHtml) {
  if (!searchTest) return "";
  const pages = Array.isArray(searchTest.pages) ? searchTest.pages : [];
  return `
    <div class="source-list us-radar-search-test-result">
      <div class="source-item">
        <strong>${escapeHtml(searchTest.query || "搜索测试")}</strong>
        <span>${escapeHtml((searchTest.providers || []).join(" / ") || "未返回 provider")} · URL ${escapeHtml(String(searchTest.urlCount || 0))} · 可读正文 ${escapeHtml(String(searchTest.hydratedPages || 0))}</span>
      </div>
      ${pages.length ? pages.map((page) => `
        <div class="source-item">
          <strong>${escapeHtml(shortUrl(page.url || ""))}</strong>
          <a href="${escapeHtml(page.url || "")}" target="_blank" rel="noopener noreferrer">${escapeHtml(page.title || page.url || "")}</a>
          <span>${escapeHtml(page.intent || "")}${page.rawTextLength ? ` · 正文 ${escapeHtml(String(page.rawTextLength))} 字符` : ""}</span>
        </div>
      `).join("") : `<p class="empty-state">没有返回可用 URL。</p>`}
    </div>
  `;
}

  const api = { normalizeRunSourceSummary, renderActionResult, renderConfigForm, renderDiscoveryObservability, renderManualCompanyForm, renderRadarCandidateFilters, renderRadarSearch, renderRuns, renderSearchTestForm, renderSourceHealth, renderSourceResults, renderUsCompanyRadarView };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyViewRadarRenderer = api;
})(typeof window !== "undefined" ? window : globalThis);
