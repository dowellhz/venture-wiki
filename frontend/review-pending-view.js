(function initWikiReviewPendingView(global) {
  const prospectusMonitorView = resolveModule("./prospectus-progress-monitor-view.js", "WikiProspectusProgressMonitorView");
  const companyDetailSectionGroupView = resolveModule("./company-detail-section-group-view.js", "WikiCompanyDetailSectionGroupView");
  const companyDetailSectionOrder = resolveModule("../shared/company-detail-section-order.js", "WikiCompanyDetailSectionOrder");
  const domesticCompanyCoreSections = companyDetailSectionOrder.DOMESTIC_COMPANY_DETAIL_CORE_SECTIONS;

  function renderPendingDraft({ $, ingestPending, templates = {}, escapeHtml, formatRichText }) {
    const pendingStopped = ingestPending.status === "failed" || ingestPending.status === "cancelled";
    $("#draftDetail").innerHTML = `
      <div class="pending-panel ${pendingStopped ? "failed" : ""}">
        <div class="pending-head">
          ${pendingStopped ? `<span class="pending-stop-dot" aria-hidden="true"></span>` : `<span class="spinner" aria-hidden="true"></span>`}
          <div>
            <h3>${ingestPending.status === "cancelled" ? "草稿生成已终止" : ingestPending.status === "failed" ? "草稿生成失败" : "正在生成更新"}</h3>
            <p class="muted">${escapeHtml(ingestPending.message)}</p>
          </div>
          ${ingestPending.status === "running" ? `<button class="ghost-button danger-button compact-button pending-cancel-button" type="button" data-cancel-pending="${escapeHtml(ingestPending.jobId || ingestPending.id)}">终止生成</button>` : ""}
        </div>
        <div class="pending-meta">
          <span class="tag">${escapeHtml(ingestPending.entryType || "公司")}：${escapeHtml(ingestPending.companyName)}</span>
          <span class="tag">上传员工：${escapeHtml(ingestPending.uploader)}</span>
          <span class="tag">渠道：${escapeHtml(ingestPending.channel)}</span>
          <span class="tag">${ingestPending.channel === "条目重新生成" ? "来源" : "文件"} ${ingestPending.fileCount || 0} 个${ingestPending.hasText ? " + 粘贴文本" : ""}</span>
        </div>
        <div class="pending-steps">
          ${ingestPending.steps.map((step) => `
            <div class="pending-step ${step.state}">
              <span></span>
              <strong>${escapeHtml(step.name)}</strong>
            </div>
          `).join("")}
        </div>
        ${renderBackendProgress(ingestPending, escapeHtml)}
        ${renderPendingFieldChanges(ingestPending, templates, escapeHtml, formatRichText)}
        <p class="pending-note">${ingestPending.status === "running" ? "可以停留在本页等待，也可以终止本次生成。" : "本次任务没有写入新的更新内容。"}</p>
      </div>
    `;
  }

  function renderPendingFieldChanges(ingestPending, templates, escapeHtml, formatRichText) {
    const events = Array.isArray(ingestPending.backendProgress) ? ingestPending.backendProgress : [];
    const fieldEvents = compactFieldUpdateEvents(events);
    const preview = buildPendingEntryPreview(ingestPending, fieldEvents, templates);
    return `
      <div class="pending-field-changes">
        <div class="pending-field-changes-head">
          <strong>数据变化</strong>
          <span>${fieldEvents.length ? `${fieldEvents.length} 项处理中` : "等待 AI 生成字段"}</span>
        </div>
        ${fieldEvents.length ? `
          ${renderPendingEntryPreview(preview, escapeHtml, formatRichText)}
        ` : `<div class="pending-field-change-empty">公开资料和上传资料合并完成后，这里会逐项显示处理前内容和 AI 生成后的内容。</div>`}
      </div>
    `;
  }

  function compactFieldUpdateEvents(events) {
    const byField = new Map();
    for (const event of events) {
      if (event?.stage !== "field-update" || !event.field) continue;
      byField.set(`${event.fieldKind || ""}:${event.field}`, event);
    }
    return Array.from(byField.values()).slice(-40);
  }

  function buildPendingEntryPreview(ingestPending, fieldEvents, templates = {}) {
    const eventByKey = new Map();
    for (const event of fieldEvents) {
      eventByKey.set(liveFieldKey(event.fieldKind, event.field), event);
    }
    const type = "公司";
    const sectionTitles = (templates[type] && templates[type].length)
      ? templates[type]
      : domesticCompanyCoreSections;
    return {
      title: fieldEvents.find((event) => event.entryTitle)?.entryTitle || ingestPending.companyName || ingestPending.title || "待生成条目",
      summary: eventByKey.get(liveFieldKey("summary", "摘要")),
      companyIntro: eventByKey.get(liveFieldKey("companyIntro", "公司介绍"))
        || eventByKey.get(liveFieldKey("section", "公司简介")),
      sections: sectionTitles.map((title) => ({
        title,
        event: eventByKey.get(liveFieldKey("section", title))
      }))
    };
  }

  function liveFieldKey(kind, field) {
    return `${kind || ""}:${field || ""}`;
  }

  function renderPendingEntryPreview(preview, escapeHtml, formatRichText) {
    const summaryHtml = renderPendingPreviewBody(preview.summary, "原内容为空", escapeHtml, formatRichText);
    const companyIntroHtml = preview.companyIntro
      ? `
        <section class="wiki-section wiki-lead-section pending-preview-section ${escapeHtml(preview.companyIntro.status || "")}">
          <div class="section-title-row">
            <h3>公司介绍</h3>
          </div>
          <div class="wiki-lead">${renderPendingPreviewBody(preview.companyIntro, "原内容为空", escapeHtml, formatRichText)}</div>
        </section>
      `
      : "";
    return `
      <article class="wiki-article pending-wiki-preview">
        <div class="article-title pending-preview-title">
          <div>
            <h2>${escapeHtml(preview.title)}</h2>
            <div class="summary rich-text compact-rich-text ${escapeHtml(preview.summary?.status || "waiting")}">${summaryHtml}</div>
          </div>
          <div class="tag-row">
            <span class="tag">公司</span>
            <span class="tag">生成中</span>
          </div>
        </div>
        ${companyIntroHtml}
        ${pendingPreviewSectionBlocks(preview.sections)
          .map((block, index) => renderPendingPreviewSectionBlock(block, index, escapeHtml, formatRichText))
          .join("")}
      </article>
    `;
  }
  function pendingPreviewSectionBlocks(sections = []) {
    const entries = (sections || []).map((section) => [section.title, section]);
    return companyDetailSectionGroupView.buildSectionBlocks?.("公司", entries)
      || entries.map((entry) => ({ kind: "section", entry }));
  }
  function renderPendingPreviewSectionBlock(block, index, escapeHtml, formatRichText) {
    if (block.kind === "group") {
      return companyDetailSectionGroupView.renderGroupHeading(block, {
        escapeHtml,
        idPrefix: "pending-section-group",
        className: "pending-preview-group"
      });
    }
    const { title, event } = block.entry?.[1] || {};
    return `
      <section class="wiki-section pending-preview-section ${escapeHtml(event?.status || "waiting")}" id="pending-entry-section-${index + 1}">
        <div class="section-title-row">
          <h3>${escapeHtml(title)}${renderFieldStatusBadge(event, escapeHtml)}</h3>
        </div>
        <div class="rich-text compact-rich-text">
          ${renderPendingPreviewBody(event, "原内容为空", escapeHtml, formatRichText)}
        </div>
      </section>
    `;
  }
  function renderFieldStatusBadge(event, escapeHtml) {
    const label = fieldStatusLabel(event?.fieldStatus);
    if (!label) return "";
    return ` <span class="tag pending-field-status ${escapeHtml(event.fieldStatus)}">${escapeHtml(label)}</span>`;
  }

  function fieldStatusLabel(value) {
    const labels = {
      done: "完成",
      failed_no_evidence: "无证据",
      kept_existing: "保留旧值",
      failed_timeout: "超时",
      failed_error: "失败"
    };
    return labels[String(value || "")] || "";
  }

  function renderPendingPreviewBody(event, pendingText, escapeHtml, formatRichText) {
    if (!event) return `<p>${escapeHtml(pendingText)}</p>`;
    const value = String(event.after || "").trim() || String(event.before || "").trim();
    if (!value) return `<p>${escapeHtml(pendingText)}</p>`;
    if (typeof formatRichText === "function") return formatRichText(value);
    return escapeHtml(value).replace(/\n/g, "<br>");
  }

  function renderBackendProgress(ingestPending, escapeHtml) {
    const events = Array.isArray(ingestPending.backendProgress) ? ingestPending.backendProgress : [];
    if (!events.length) {
      return `<div class="pending-backend-status compact"><strong>后端状态</strong><p>${escapeHtml(ingestPending.message || "等待后端返回处理进度。")}</p></div>`;
    }
    const statusEvents = compactBackendStatusEvents(events);
    const latest = statusEvents.at(-1);
    if (!latest) {
      return `<div class="pending-backend-status compact"><strong>后端状态</strong><p>${escapeHtml(ingestPending.message || "等待后端返回处理进度。")}</p></div>`;
    }
    const prospectusEvents = statusEvents.filter((event) => event?.monitor?.kind === "prospectus" || String(event?.stage || "").startsWith("prospectus-"));
    const timeline = prospectusEvents.length ? prospectusMonitorView.compactTimeline(prospectusEvents) : [latest];
    return `
      <div class="pending-backend-status compact ${prospectusEvents.length ? "prospectus-monitor" : ""}">
        <strong>${prospectusEvents.length ? "招股书分析监控" : "后端状态"}</strong>
        <div class="pending-backend-status-list">
          ${prospectusEvents.length ? prospectusMonitorView.renderSummary(prospectusEvents, escapeHtml) : ""}
          ${timeline.map((event) => renderBackendStatusEvent(event, escapeHtml)).join("")}
        </div>
      </div>
    `;
  }

  function renderBackendStatusEvent(event, escapeHtml) {
    const detail = formatBackendDetail(event.detail || "");
    return `
      <p class="${escapeHtml(statusLevelClass(event.status))}">
        <span>${escapeHtml(formatProgressTime(event.updatedAt))}</span>
        <em>${escapeHtml(stageLabel(event.stage))}</em>
        ${escapeHtml(event.message || "")}
        ${detail ? `<small title="${escapeHtml(event.detail || "")}">${escapeHtml(detail)}</small>` : ""}
      </p>
    `;
  }

  function compactBackendStatusEvents(events) {
    const result = [];
    const seen = new Set();
    for (const event of events) {
      if (!event?.message) continue;
      if (event.stage === "field-update" && event.after) continue;
      const key = [
        event.stage || "",
        event.fieldKind || "",
        event.field || "",
        event.companyResearchGroup || "",
        event.message || "",
        event.detail || "",
        event.status || ""
      ].join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(event);
    }
    return result.length ? result : events.filter((event) => event?.message);
  }

  function statusLevelClass(status) {
    const normalized = String(status || "").toLowerCase();
    if (["failed", "error", "cancelled"].includes(normalized)) return "error";
    if (["retrying", "warn", "warning"].includes(normalized)) return "warn";
    if (["done", "ready", "success", "completed"].includes(normalized)) return "success";
    return "";
  }

  function formatBackendDetail(value) {
    const text = String(value || "").trim();
    if (!text) return "";
    return text.replace(/https?:\/\/[^\s]+/g, (urlText) => shortenUrlForStatus(urlText));
  }

  function shortenUrlForStatus(urlText) {
    try {
      const url = new URL(urlText);
      const path = decodeURIComponent(url.pathname || "/").replace(/\/{2,}/g, "/");
      const compactPath = path.length > 36 ? `${path.slice(0, 34)}...` : path;
      return `${url.hostname}${compactPath}${url.search ? "?..." : ""}`;
    } catch {
      return urlText.length > 60 ? `${urlText.slice(0, 57)}...` : urlText;
    }
  }

  function formatProgressTime(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleTimeString("zh-CN", { hour12: false });
  }

  function stageLabel(stage) {
    const labels = {
      prepare: "准备",
      "public-enrichment": "检索",
      "ai-analysis": "AI/RAG",
      "archive-vector": "归档",
      "write-review": "写入更新",
      "field-update": "字段更新",
      publish: "发布",
      quality: "质量门",
      recover: "恢复",
      expired: "过期",
      polling: "轮询",
      submitted: "已提交",
      fetching: "PDF 归档",
      parsing: "PDF 解析",
      parsed: "解析完成",
      "prospectus-ocr": "页面提取",
      "prospectus-research-plan": "核验计划",
      "prospectus-agentic-search": "外部补证",
      "prospectus-evidence-dossier": "证据档案",
      "prospectus-analysis": "报告生成",
      "prospectus-quality": "质量门",
      "prospectus-fact-audit": "事实审计",
      "prospectus-analysis-repair": "报告修复",
      "prospectus-persist": "草稿入库"
    };
    return labels[stage] || stage || "处理";
  }

  function resolveModule(path, globalName) {
    if (typeof module !== "undefined" && module.exports && typeof require === "function") return require(path);
    return global[globalName];
  }

  const api = { renderPendingDraft, renderBackendProgress };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiReviewPendingView = api;
})(typeof window !== "undefined" ? window : globalThis);
