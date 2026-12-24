(function initWikiStatusView(global) {
  const operationConsoleView = typeof require === "function"
    ? require("./operation-console-view.js")
    : (global.WikiFeatureRegistry?.resolve?.("operation-console") || global.WikiOperationConsoleView);

  function renderStatusView({
    $,
    status,
    operations,
    operationFilter = {},
    jobs,
    radar,
    loading = false,
    error = "",
    escapeHtml = (value) => String(value || ""),
    formatDisplayTimestamp = (value) => String(value || "")
  }) {
    const target = $("#systemStatusPanel");
    if (!target) return;
    target.innerHTML = `
      <div class="status-page-head">
        <div>
          <h2>系统状态</h2>
          <p>本机服务资源使用与后台任务运行情况。</p>
        </div>
        <button class="ghost-button status-refresh-button" type="button" data-refresh-system-status ${loading ? "disabled" : ""}>刷新</button>
      </div>
      ${error ? `<p class="status-error">${escapeHtml(error)}</p>` : ""}
      ${loading && !status ? `<p class="empty">正在读取系统状态...</p>` : renderStatusContent({ status, operations, operationFilter, jobs, radar, escapeHtml, formatDisplayTimestamp })}
    `;
  }

  function renderStatusContent({ status, operations, operationFilter, jobs, radar, escapeHtml, formatDisplayTimestamp }) {
    if (!status) return "";
    const allOperationRuns = Array.isArray(operations?.runs) ? operations.runs : null;
    const operationRuns = allOperationRuns
      ? operationConsoleView.filterOperationRuns(allOperationRuns, operationFilter)
      : null;
    const activeRuns = operationRuns
      ? operationRuns.filter((run) => run.state === "running" || run.state === "queued")
      : null;
    const recentRuns = operationRuns
      ? operationRuns.filter((run) => run.state !== "running" && run.state !== "queued")
      : null;
    const activeJobs = activeRuns || (Array.isArray(jobs?.activeJobs) ? jobs.activeJobs : []);
    const completedJobs = recentRuns || (Array.isArray(jobs?.completedJobs) ? jobs.completedJobs : []);
    const radarJobCompanyById = buildRadarJobCompanyMap(radar);
    const processMemory = status.process?.memory || {};
    const systemMemory = status.system?.memory || {};
    const cpu = status.process?.cpu || {};
    const loadAverage = Array.isArray(status.system?.loadAverage) ? status.system.loadAverage : [];
    return `
      <div class="status-grid">
        ${renderMetricCard("进程 CPU", `${formatPercent(cpu.percentSinceStart)}%`, `累计 user ${formatNumber(cpu.userMicros)}us / system ${formatNumber(cpu.systemMicros)}us`)}
        ${renderMetricCard("系统负载", loadAverage.map((item) => Number(item || 0).toFixed(2)).join(" / ") || "0.00", `${escapeHtml(status.system?.cpuCount || 0)} 核 CPU`)}
        ${renderMetricCard("进程内存", formatBytes(processMemory.rss), `Heap ${formatBytes(processMemory.heapUsed)} / ${formatBytes(processMemory.heapTotal)}`)}
        ${renderMetricCard("系统内存", `${formatBytes(systemMemory.used)} / ${formatBytes(systemMemory.total)}`, `剩余 ${formatBytes(systemMemory.free)}`)}
      </div>
      ${allOperationRuns ? operationConsoleView.renderOperationFilters(operationFilter, allOperationRuns, escapeHtml) : ""}
      <section class="status-section">
        <div class="status-section-head">
          <h3>正在运行</h3>
          <span>${activeJobs.length} 个</span>
        </div>
        ${activeJobs.length ? `
          <div class="status-task-list">
            ${activeJobs.map((job) => operationRuns
              ? operationConsoleView.renderOperationRun(job, escapeHtml, formatDisplayTimestamp)
              : renderJobRow(job, escapeHtml, formatDisplayTimestamp, radarJobCompanyById)).join("")}
          </div>
        ` : `<p class="empty">当前没有正在运行的自动化流程。</p>`}
      </section>
      <details class="status-section compact-settings-details">
        <summary class="status-section-head">
          <h3>最近运行结果</h3>
          <span>${completedJobs.length} 个</span>
        </summary>
        ${completedJobs.length ? `
          <div class="status-task-list compact">
            ${completedJobs.slice(0, 20).map((job) => operationRuns
              ? operationConsoleView.renderOperationRun(job, escapeHtml, formatDisplayTimestamp)
              : renderCompletedJobRow(job, escapeHtml, formatDisplayTimestamp, radarJobCompanyById)).join("")}
          </div>
        ` : `<p class="empty">暂无最近运行结果。</p>`}
      </details>
      ${operationConsoleView.renderOperationWarnings(operations?.warnings, escapeHtml)}
      <p class="status-footnote">更新时间：${escapeHtml(formatDisplayTimestamp(status.time) || status.time || "")} · PID ${escapeHtml(status.process?.pid || "")}</p>
    `;
  }

  function renderMetricCard(label, value, detail) {
    return `
      <article class="status-metric-card">
        <span>${label}</span>
        <strong>${value}</strong>
        <p>${detail}</p>
      </article>
    `;
  }

  function renderJobRow(job, escapeHtml, formatDisplayTimestamp, radarJobCompanyById) {
    const progress = job.progress || job.lastProgress || {};
    const title = jobDisplayTitle(job, radarJobCompanyById);
    return `
      <article class="status-task-row">
        <div>
          <strong>${escapeHtml(title)}</strong>
          <p>${escapeHtml(progress.message || statusText(job.status) || "运行中")}</p>
        </div>
        <div class="status-task-meta">
          <span class="status-pill ${escapeHtml(job.status || "running")}">${escapeHtml(statusText(job.status))}</span>
          <time>${escapeHtml(formatDisplayTimestamp(job.startedAt) || job.startedAt || "")}</time>
        </div>
      </article>
    `;
  }

  function renderCompletedJobRow(job, escapeHtml, formatDisplayTimestamp, radarJobCompanyById) {
    const ok = job.status === "completed" || job.ok;
    const title = jobDisplayTitle(job, radarJobCompanyById);
    return `
      <article class="status-task-row completed">
        <div>
          <strong>${escapeHtml(title)}</strong>
          <p>${escapeHtml(job.error || (ok ? "已完成" : statusText(job.status)))}</p>
        </div>
        <div class="status-task-meta">
          <span class="status-pill ${ok ? "completed" : "failed"}">${escapeHtml(statusText(job.status))}</span>
          <time>${escapeHtml(formatDisplayTimestamp(job.completedAt) || job.completedAt || "")}</time>
        </div>
      </article>
    `;
  }

  function jobDisplayTitle(job = {}, radarJobCompanyById = new Map()) {
    const payload = job.payload || {};
    const result = job.result || {};
    const progress = job.progress || job.lastProgress || {};
    const jobId = String(job.jobId || job.id || "").trim();
    const taskType = jobTaskTypeLabel(job);
    if (isPersonEnrichmentJob(job)) {
      const personName = payload.personName || result.personName || progress.personName || "";
      const companyName = payload.companyName || result.companyName || progress.companyName || "";
      if (personName && companyName) return `${taskType} · ${personName}（${companyName}）`;
      if (personName) return `${taskType} · ${personName}`;
    }
    const companyName = payload.entryName
      || payload.companyName
      || payload.title
      || result.entryTitle
      || result.companyName
      || progress.entryTitle
      || progress.companyName
      || extractQuotedJobTitle(progress.message)
      || (jobId ? radarJobCompanyById.get(jobId) : "")
      || "";
    if (companyName) return taskType ? `${taskType} · ${companyName}` : companyName;
    if (/financing[_-]radar/i.test(String(jobId || job.type || ""))) return jobId || "融资雷达";
    return job.type || job.jobId || "后台任务";
  }

  function jobTaskTypeLabel(job = {}) {
    const value = String(job.type || job.jobId || job.id || "");
    if (job.payload?.entryType === "行业" && (job.payload?.channel === "飞书" || /feishu[_-]?report/i.test(value) || /report/i.test(job.payload?.sourceType || ""))) return "飞书 report";
    if (job.payload?.entryType === "行业") return "行业 report";
    if (/financing[_-]radar/i.test(value) || job.payload?.channel === "融资雷达") return "融资雷达";
    if (isPersonEnrichmentValue(value)) return "补全个人信息";
    if (/wiki[_-]?lint|lint/i.test(value)) return "质量检查";
    if (/company[_-]?ingest|ingest/i.test(value)) return "入库";
    return job.type ? String(job.type) : "";
  }

  function isPersonEnrichmentJob(job = {}) {
    return isPersonEnrichmentValue(String(job.type || job.jobId || job.id || ""));
  }

  function isPersonEnrichmentValue(value = "") {
    return /person[_-]?enrichment/i.test(value) || /person[_-]?ceo[_-]?enrichment/i.test(value);
  }

  function extractQuotedJobTitle(value) {
    const text = String(value || "");
    const match = text.match(/「([^」]{2,120})」/);
    if (!match?.[1]) return "";
    if (!/(report|Deep Research|研究|报告|入库|生成)/i.test(text)) return "";
    return match[1].trim();
  }

  function buildRadarJobCompanyMap(radar = {}) {
    const map = new Map();
    const add = (jobId, companyName) => {
      const key = String(jobId || "").trim();
      const value = String(companyName || "").trim();
      if (key && value) map.set(key, value);
    };
    const addFromRecord = (record = {}) => {
      const companyName = record.companyName || record.entryTitle || record.title || record.entryName || "";
      [
        record.autoIngestJobId,
        record.ingestJobId,
        record.jobId,
        record.lastJobId,
        record.activeJobId
      ].forEach((jobId) => add(jobId, companyName));
    };
    (Array.isArray(radar?.candidates) ? radar.candidates : []).forEach(addFromRecord);
    (Array.isArray(radar?.runs) ? radar.runs : []).forEach(addFromRecord);
    return map;
  }

  function statusText(status) {
    const value = String(status || "running");
    return {
      queued: "排队中",
      running: "运行中",
      completed: "已完成",
      failed: "失败",
      cancelled: "已取消",
      blocked: "已阻断"
    }[value] || value;
  }

  function formatBytes(value) {
    const bytes = Number(value || 0);
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${(bytes / Math.pow(1024, index)).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
  }

  function formatPercent(value) {
    const number = Number(value || 0);
    return Number.isFinite(number) ? number.toFixed(2) : "0.00";
  }

  function formatNumber(value) {
    const number = Number(value || 0);
    return Number.isFinite(number) ? Math.round(number).toLocaleString("en-US") : "0";
  }

  function replaceOperationRun({
    $,
    run,
    escapeHtml = String,
    formatDisplayTimestamp = String
  } = {}) {
    const target = findOperationRunNode($, run?.id);
    if (!target) return false;
    target.outerHTML = operationConsoleView.renderOperationRun(
      run,
      escapeHtml,
      formatDisplayTimestamp,
      { open: target.open === true }
    );
    return true;
  }

  function renderOperationDetailError({
    $,
    runId,
    error,
    escapeHtml = String
  } = {}) {
    const target = findOperationRunNode($, runId);
    const detail = target?.querySelector?.(".operation-run-detail");
    if (!detail) return false;
    const existing = detail.querySelector?.(".operation-detail-error");
    if (existing) {
      existing.textContent = String(error || "详情读取失败");
      return true;
    }
    detail.insertAdjacentHTML?.(
      "afterbegin",
      `<p class="operation-detail-error">${escapeHtml(error || "详情读取失败")}</p>`
    );
    return true;
  }

  function findOperationRunNode($, runId) {
    const panel = $("#systemStatusPanel");
    const id = String(runId || "");
    return Array.from(panel?.querySelectorAll?.("[data-operation-run-id]") || [])
      .find((node) => node.dataset?.operationRunId === id) || null;
  }

  global.WikiStatusView = {
    renderStatusView,
    replaceOperationRun,
    renderOperationDetailError,
    formatBytes
  };
  if (typeof module !== "undefined" && module.exports) module.exports = global.WikiStatusView;
})(typeof window !== "undefined" ? window : globalThis);
