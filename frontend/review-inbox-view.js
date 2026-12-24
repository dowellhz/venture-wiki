(function initWikiReviewInboxView(global) {
  const KIND_LABELS = {
    draft: "草稿",
    person_duplicate: "人物去重"
  };

  function create({ escapeHtml = (value) => String(value || "") } = {}) {
    function render(state = {}) {
      if (state.status === "loading" || state.status === "idle") {
        return '<div class="review-inbox-empty">正在加载待办...</div>';
      }
      if (state.status === "error") {
        return `<div class="review-inbox-empty error">待办加载失败：${escapeHtml(state.error || "未知错误")}</div>`;
      }
      const payload = state.payload || {};
      const items = Array.isArray(payload.items) ? payload.items : [];
      return `
        ${renderSummary(payload.summary)}
        ${payload.warnings?.length ? `<p class="muted">部分待办来源暂不可用：${escapeHtml(payload.warnings.map((item) => KIND_LABELS[item.kind] || item.kind).join("、"))}</p>` : ""}
        <div class="review-inbox-list">
          ${items.length ? items.map(renderItem).join("") : '<div class="review-inbox-empty">当前没有待处理事项</div>'}
        </div>
      `;
    }

    function renderSummary(summary = {}) {
      const byKind = summary.byKind || {};
      return `
        <div class="review-inbox-summary">
          <span><strong>${escapeHtml(String(summary.total || 0))}</strong> 全部</span>
          ${Object.entries(KIND_LABELS).map(([kind, label]) => (
            `<span><strong>${escapeHtml(String(byKind[kind] || 0))}</strong> ${label}</span>`
          )).join("")}
        </div>
      `;
    }

    function renderItem(item = {}) {
      const action = item.actions?.[0] || {};
      const reasons = Array.isArray(item.reasons) && item.reasons.length ? item.reasons : [item.summary || "待办原因未记录"];
      const actionTarget = reviewItemActionTarget(item);
      return `
        <article class="review-inbox-item review-severity-${escapeHtml(item.severity || "low")}">
          <div>
            <small>${escapeHtml(KIND_LABELS[item.kind] || item.kind || "待办")} · ${escapeHtml(severityLabel(item.severity))}</small>
            <strong>${escapeHtml(item.title || "未命名待办")}</strong>
            <p><span class="review-inbox-reason-label">待办原因：</span>${escapeHtml(reasons.join("；"))}</p>
          </div>
          <div class="review-inbox-direct-action">
            <p>${escapeHtml(actionInstruction(item))}</p>
            <a class="primary-button compact-button" href="${escapeHtml(reviewItemHref(item, action))}"${actionTarget ? ` data-operation-draft="${escapeHtml(actionTarget)}"` : ""}>${escapeHtml(action.label || "打开")}</a>
          </div>
        </article>
      `;
    }

    function renderWatchFeed(state = {}) {
      if (state.status === "loading" || state.status === "idle") return '<div class="review-inbox-empty">正在加载关注动态...</div>';
      if (state.status === "error") return `<div class="review-inbox-empty error">关注动态加载失败：${escapeHtml(state.error || "未知错误")}</div>`;
      const items = Array.isArray(state.payload?.items) ? state.payload.items : [];
      return `
        <div class="review-inbox-summary">
          <span><strong>${escapeHtml(String(state.payload?.unread || 0))}</strong> 未读更新</span>
          ${items.length ? '<button class="ghost-button compact-button" type="button" data-watch-feed-seen>全部标为已读</button>' : ""}
        </div>
        <div class="review-inbox-list">
          ${items.map((item) => `
            <article class="review-inbox-item${item.unread ? " review-severity-medium" : ""}">
              <div>
                <small>${escapeHtml(item.unread ? "未读更新" : "已读")} · 版本 ${escapeHtml(String(item.versionNo || 0))}</small>
                <strong>${escapeHtml(item.label || item.refId || "")}</strong>
                <p>${escapeHtml(item.reason || item.source || "档案发生更新")}</p>
              </div>
              <a class="ghost-button compact-button" href="${escapeHtml(watchItemHref(item))}">查看</a>
            </article>
          `).join("") || '<div class="review-inbox-empty">关注的条目暂无新版本</div>'}
        </div>
      `;
    }

    return { render, renderWatchFeed };
  }

  function watchItemHref(item = {}) {
    if (item.refType === "us_company") {
      return `?${new URLSearchParams({ view: "us", usCompany: item.refId || "" }).toString()}`;
    }
    return `?${new URLSearchParams({ view: "wiki", entry: item.refId || "" }).toString()}`;
  }

  function reviewItemHref(item = {}, action = {}) {
    const view = action.targetView || "review";
    const params = new URLSearchParams({ view });
    const actionTarget = reviewItemActionTarget(item);
    if (actionTarget) params.set("draft", actionTarget);
    return `?${params.toString()}`;
  }

  function reviewItemActionTarget(item = {}) {
    if (!KIND_LABELS[item.kind]) return "";
    return String(item.target?.refId || "").trim();
  }

  function actionInstruction(item = {}) {
    if (item.kind === "draft") return "将进入草稿审核页并定位到该草稿，可查看完整质量检查、来源和阻断项。";
    if (item.kind === "person_duplicate") return "将进入人物核验界面，可比较两侧档案后确认合并或保持分开。";
    return "将进入对应处理页面。";
  }

  function severityLabel(value) {
    return {
      critical: "紧急",
      high: "高优先级",
      medium: "待处理",
      low: "一般",
      info: "提示"
    }[value] || "一般";
  }

  const api = { actionInstruction, create, reviewItemActionTarget, reviewItemHref, severityLabel, watchItemHref };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiReviewInboxView = api;
})(typeof window !== "undefined" ? window : globalThis);
