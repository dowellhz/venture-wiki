(function initWikiOperationConsoleView(global) {
  const OPERATION_VIEW_TARGETS = new Set(["admin", "radar", "us-radar", "ingest"]);

  function renderOperationRun(run, escapeHtml, formatDisplayTimestamp, options = {}) {
    const stateClass = operationStateClass(run);
    const timestamp = run.finishedAt || run.updatedAt || run.startedAt || "";
    const events = Array.isArray(run.events) ? run.events : [];
    const metrics = Object.entries(run.metrics || {});
    const actions = Array.isArray(run.actions) ? run.actions : [];
    return `
      <details class="status-task-row operation-run ${escapeHtml(stateClass)}"
        data-operation-run-id="${escapeHtml(run.id || "")}" ${options.open ? "open" : ""}>
        <summary class="operation-run-summary" data-operation-detail="${escapeHtml(run.id || "")}">
          <span>
            <strong>${escapeHtml(run.title || run.type || "自动化流程")}</strong>
            <small>${escapeHtml(operationSourceLabel(run.source))}</small>
            <p>${escapeHtml(run.message || operationStatusText(run))}</p>
          </span>
          <span class="status-task-meta">
            <span class="status-pill ${escapeHtml(stateClass)}">${escapeHtml(operationStatusText(run))}</span>
            <time>${escapeHtml(formatDisplayTimestamp(timestamp) || timestamp)}</time>
          </span>
        </summary>
        <div class="operation-run-detail">
          ${run.blocking ? `<p class="operation-run-blocking">需要关注：${escapeHtml(run.message || "流程被阻断")}</p>` : ""}
          ${metrics.length ? `
            <dl class="operation-run-metrics">
              ${metrics.map(([key, value]) => `<div><dt>${escapeHtml(metricLabel(key))}</dt><dd>${escapeHtml(formatMetricValue(value))}</dd></div>`).join("")}
            </dl>
          ` : ""}
          ${events.length ? `
            <ol class="operation-run-events">
              ${events.slice(-12).map((item) => `
                <li>
                  <time>${escapeHtml(formatDisplayTimestamp(item.at) || item.at || "")}</time>
                  <span>${escapeHtml(item.message || item.stage || item.status || "")}</span>
                </li>
              `).join("")}
            </ol>
          ` : `<p class="empty">该来源没有提供更细的进度事件。</p>`}
          ${renderOperationActions(actions, escapeHtml, run.actionState)}
        </div>
      </details>
    `;
  }

  function renderOperationActions(actions = [], escapeHtml = String, actionState = null) {
    const controls = actions.map((action) => renderOperationAction(action, escapeHtml, actionState)).filter(Boolean);
    const feedback = renderOperationActionFeedback(actionState, escapeHtml);
    if (!controls.length && !feedback) return "";
    return `
      <div class="operation-run-actions" aria-label="运行记录后续操作">
        ${controls.join("")}
        ${feedback}
      </div>
    `;
  }

  function renderOperationAction(action = {}, escapeHtml = String, actionState = null) {
    const label = escapeHtml(action.label || "打开");
    const targetId = escapeHtml(action.targetId || "");
    if (!action.targetId) return "";
    if (action.type === "open_entry") {
      return `<button class="ghost-button" type="button" data-entry="${targetId}" data-entry-title="${escapeHtml(action.targetTitle || "")}">${label}</button>`;
    }
    if (action.type === "open_draft") {
      return `<button class="ghost-button" type="button" data-operation-draft="${targetId}">${label}</button>`;
    }
    if (action.type === "open_view" && OPERATION_VIEW_TARGETS.has(String(action.targetId))) {
      return `<button class="ghost-button" type="button" data-view="${targetId}">${label}</button>`;
    }
    if (action.type === "cancel_job") {
      const pending = actionState?.actionId === action.id && actionState?.status === "pending";
      const completed = actionState?.actionId === action.id && actionState?.status === "success";
      const text = pending ? "终止中…" : completed ? "已请求终止" : label;
      return `<button class="ghost-button danger-button" type="button" data-operation-cancel="${targetId}" ${pending || completed ? "disabled" : ""}>${text}</button>`;
    }
    return "";
  }

  function renderOperationActionFeedback(actionState, escapeHtml = String) {
    if (!actionState?.message) return "";
    const status = ["pending", "success", "error"].includes(actionState.status)
      ? actionState.status
      : "pending";
    return `<p class="operation-action-feedback ${status}" role="status">${escapeHtml(actionState.message)}</p>`;
  }

  function renderOperationFilters(filter = {}, runs = [], escapeHtml = String) {
    const sources = Array.from(new Set((Array.isArray(runs) ? runs : []).map((run) => run.source).filter(Boolean)));
    return `
      <div class="operation-filter-bar" aria-label="运行记录筛选">
        <div>
          <span>来源</span>
          ${filterButtons([
            ["", "全部"],
            ...sources.map((source) => [source, operationSourceLabel(source)])
          ], filter.source, "source", escapeHtml)}
        </div>
        <div>
          <span>状态</span>
          ${filterButtons([
            ["", "全部"],
            ["active", "进行中"],
            ["attention", "需关注"],
            ["completed", "已完成"]
          ], filter.state, "state", escapeHtml)}
        </div>
      </div>
    `;
  }

  function filterOperationRuns(runs = [], filter = {}) {
    return (Array.isArray(runs) ? runs : []).filter((run) => (
      (!filter.source || run.source === filter.source)
      && matchesStateFilter(run, filter.state)
    ));
  }

  function renderOperationWarnings(warnings, escapeHtml) {
    const items = Array.isArray(warnings) ? warnings : [];
    if (!items.length) return "";
    return `
      <details class="status-section compact-settings-details operation-warnings">
        <summary class="status-section-head">
          <h3>数据源提示</h3>
          <span>${items.length} 个</span>
        </summary>
        <ul>
          ${items.map((item) => `<li>${escapeHtml(operationSourceLabel(item.source))}：${escapeHtml(item.error || "读取失败")}</li>`).join("")}
        </ul>
      </details>
    `;
  }

  function operationStateClass(run = {}) {
    if (run.outcome === "draft_blocked" || run.outcome === "publish_failed" || run.blocking) return "blocked";
    return run.state || "queued";
  }

  function operationStatusText(run = {}) {
    if (run.outcome === "draft_blocked") return "草稿已保留";
    if (run.outcome === "publish_failed") return "发布失败";
    if (run.outcome === "execution_failed") return "执行失败";
    if (run.outcome === "retry_scheduled") return "等待重试";
    if (run.outcome === "published") return "已发布";
    if (run.outcome === "completed_with_errors") return "部分失败";
    return {
      queued: "排队中",
      running: "运行中",
      completed: "已完成",
      failed: "失败",
      cancelled: "已取消"
    }[run.state] || run.state || "运行记录";
  }

  function operationSourceLabel(source) {
    return {
      job: "通用任务",
      wiki_lint: "Wiki Lint",
      financing_radar: "中文融资雷达",
      us_company_radar: "海外融资雷达",
      batch_ingest: "批量入库",
      content_relation: "内容关系"
    }[source] || source || "运行记录";
  }

  function metricLabel(key) {
    return {
      healthScore: "健康分",
      open: "未解决",
      resolved: "已解决",
      findingsCreated: "新发现",
      autoApplyAttempted: "自动修复尝试",
      autoApplySucceeded: "自动修复成功",
      autoApplyFailed: "自动修复失败",
      lookbackDays: "回看天数",
      found: "发现候选",
      stored: "保留候选",
      enriched: "完成补全",
      autoLinked: "自动关联",
      autoPublished: "自动入库",
      batchTotal: "批次总数",
      batchPending: "等待处理",
      batchRunning: "正在处理",
      batchSucceeded: "处理成功",
      batchFailed: "处理失败",
      batchDiscarded: "自动丢弃",
      attempts: "执行次数",
      ownerType: "对象类型",
      nextAttemptAt: "下次重试",
      persisted: "持久化",
      resumed: "恢复执行",
      resumable: "可恢复",
      cancelable: "可在此终止",
      executionControl: "执行控制权",
      version: "版本",
      pid: "进程 ID",
      command: "启动命令"
    }[key] || key;
  }

  function formatMetricValue(value) {
    if (typeof value === "boolean") return value ? "是" : "否";
    if (value === "local_process") return "当前服务进程";
    if (value === "external_or_recovery") return "其他 Worker 或恢复流程";
    return String(value ?? "");
  }

  function filterButtons(items, selected, kind, escapeHtml) {
    return items.map(([value, label]) => `
      <button class="ghost-button operation-filter-button ${selected === value ? "active" : ""}"
        type="button" data-operation-filter-kind="${kind}"
        data-operation-filter-value="${escapeHtml(value)}">${escapeHtml(label)}</button>
    `).join("");
  }

  function matchesStateFilter(run = {}, state = "") {
    if (!state) return true;
    if (state === "active") return run.state === "queued" || run.state === "running";
    if (state === "attention") {
      return run.blocking === true
        || run.state === "failed"
        || [
          "completed_with_errors",
          "draft_blocked",
          "publish_failed",
          "execution_failed",
          "retry_scheduled"
        ].includes(run.outcome);
    }
    if (state === "completed") return run.state === "completed" && run.blocking !== true;
    return run.state === state || run.outcome === state;
  }

  const api = {
    renderOperationRun,
    renderOperationActions,
    renderOperationWarnings,
    renderOperationFilters,
    filterOperationRuns
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiOperationConsoleView = api;
  global.WikiFeatureRegistry?.register?.({
    id: "operation-console",
    version: "1",
    routes: [{ path: "/status", view: "status" }],
    navigation: [{ label: "运行状态", href: "/status", order: 90 }],
    create: () => api
  });
})(typeof window !== "undefined" ? window : globalThis);
