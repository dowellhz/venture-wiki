(function initWikiReviewView(global) {
  const reviewModel = resolveModule("./review-model.js", "WikiReviewModel");
  const pendingView = resolveModule("./review-pending-view.js", "WikiReviewPendingView");
  const qualityView = resolveModule("./review-quality-view.js", "WikiReviewQualityView");
  const updateLogView = resolveModule("./review-update-log-view.js", "WikiReviewUpdateLogView");
  const personDuplicateReviewView = resolveModule("./person-duplicate-review-view.js", "WikiPersonDuplicateReviewView");
  const companyDetailSectionGroupView = resolveModule("./company-detail-section-group-view.js", "WikiCompanyDetailSectionGroupView");

  function renderDraftsView({
    $,
    templates = {},
    sources = [],
    drafts = [],
    ingestPending,
    selectedDraftId,
    syncCompanyIntroSection,
    escapeHtml,
    formatRichText,
    formatEditorText,
    excerpt,
    formatDisplayTimestamp,
    auditEvents = [],
    lintExecutions = [],
    reviewModel: suppliedReviewModel = null
  }) {
    updateLogView.renderUpdateLog({ $, auditEvents, lintExecutions, escapeHtml });
    const model = suppliedReviewModel || reviewModel.buildLegacyReviewModel({ drafts, sources, ingestPending, selectedDraftId, syncCompanyIntroSection });
    const visibleDrafts = model.visibleDrafts || [];
    const draftCount = $("#draftCount");
    if (draftCount) draftCount.textContent = model.draftCount ?? visibleDrafts.length;
    const nextSelectedDraftId = model.selectedDraftId || "";
    const draftList = $("#draftList");
    if (draftList) {
      draftList.innerHTML = visibleDrafts.length
        ? visibleDrafts.map((item) => renderReviewCard({
          item,
          ingestPending,
          selectedId: nextSelectedDraftId,
          escapeHtml,
          formatDisplayTimestamp
        })).join("")
        : `<div class="empty">当前没有待更新内容</div>`;
    }

    if (model.kind === "pending" && model.ingestPending) {
      pendingView.renderPendingDraft({ $, ingestPending: model.ingestPending, templates, escapeHtml, formatRichText });
      return nextSelectedDraftId;
    }

    if (model.kind === "person_duplicate_review" && model.review) {
      $("#draftDetail").innerHTML = personDuplicateReviewView.render({ review: model.review, escapeHtml });
      return nextSelectedDraftId;
    }

    if (model.kind === "draft_detail_loading") {
      $("#draftDetail").innerHTML = `
        <div class="empty">
          <strong>正在加载“${escapeHtml(model.draft?.title || "目标草稿")}”</strong>
          <p class="muted">正在核对待办与草稿 ID，并加载完整正文、来源和质检记录。</p>
        </div>
      `;
      return nextSelectedDraftId;
    }

    if (model.kind === "draft_detail_error") {
      const retryHref = `?${new URLSearchParams({ view: "review", draft: nextSelectedDraftId }).toString()}`;
      $("#draftDetail").innerHTML = `
        <div class="empty error">
          <strong>该待办的草稿详情加载失败</strong>
          <p>${escapeHtml(model.detailError || "请稍后重试")}</p>
          <a class="primary-button compact-button" href="${escapeHtml(retryHref)}">重新加载这条待办</a>
        </div>
      `;
      return nextSelectedDraftId;
    }

    if (model.kind === "missing") {
      $("#draftDetail").innerHTML = `
        <div class="empty">
          <strong>这条待办对应的草稿已不存在或已处理</strong>
          <p class="muted">系统不会改为展示其他草稿。请返回待办列表选择仍然有效的事项。</p>
        </div>
      `;
      return nextSelectedDraftId;
    }

    const draft = model.draft || null;
    if (!draft) {
      $("#draftDetail").innerHTML = `<div class="empty">请从上方“待办与审核”选择需要人工处理的事项；系统可自动处理的草稿不会占用待办工作台。</div>`;
      return nextSelectedDraftId;
    }

    const draftPages = model.draftPages || [];
    const draftCompanyIntro = model.draftCompanyIntro || draft.companyIntro || draft.summary || "";
    const draftSections = model.draftSections || {};
    const draftSourceIds = Array.isArray(draft.sourceIds) ? draft.sourceIds : [];

    $("#draftDetail").innerHTML = `
      <div class="draft-editor-head">
        <label>
          条目标题
          <input id="draftTitleInput" value="${escapeHtml(draft.title)}" />
        </label>
        <label>
          条目类型
          <select id="draftTypeInput">
            ${Object.keys(templates).map((type) => `<option ${type === draft.type ? "selected" : ""}>${escapeHtml(type)}</option>`).join("")}
          </select>
        </label>
      </div>
      <label class="draft-summary-field">
        摘要
        <textarea id="draftSummaryInput" rows="4">${escapeHtml(formatEditorText(draft.summary, { singleLine: true }))}</textarea>
      </label>
      <div class="tag-row">
        <span class="tag">${escapeHtml(draft.type)}</span>
        <span class="tag">来源 ${draftSourceIds.length}</span>
        <span class="tag">待更新</span>
        ${draft.quality ? `<span class="tag ${qualityView.qualityTagClass(draft.quality)}">质量 ${Number(draft.quality.score || 0)}</span>` : ""}
      </div>
      ${qualityView.renderDraftQuality(draft.quality, escapeHtml)}
      <div class="company-intro-edit-field form-stack">
        <div class="field-label">${escapeHtml(draft.type === "公司" ? "公司介绍" : "正文")}</div>
        <input id="draftCompanyIntroInput" type="hidden" value="${escapeHtml(formatEditorText(draftCompanyIntro, { preserveNumberedHeadings: true }))}" />
        <div id="draftCompanyIntroEditor" class="company-intro-editor-shell" tabindex="0"></div>
      </div>
      <div class="draft-section-grid">
        ${reviewSectionBlocks(draft, draftSections)
          .map((block) => renderReviewSectionBlock(block, escapeHtml, formatEditorText))
          .join("")}
      </div>
      ${renderDraftSourceLinks({ draftPages, escapeHtml, formatRichText, excerpt })}
      <div class="draft-actions">
        <button class="primary-button" type="button" data-approve="${draft.id}">发布更新</button>
        <button class="ghost-button" type="button" data-reject="${draft.id}">归档更新</button>
      </div>
    `;
    return nextSelectedDraftId;
  }

  function reviewSectionBlocks(draft = {}, sections = {}) {
    const entries = Object.entries(sections || {});
    return companyDetailSectionGroupView.buildSectionBlocks?.(draft?.type, entries)
      || entries.map((entry) => ({ kind: "section", entry }));
  }

  function renderReviewSectionBlock(block, escapeHtml, formatEditorText) {
    if (block.kind === "group") {
      return companyDetailSectionGroupView.renderGroupHeading(block, {
        escapeHtml,
        idPrefix: "review-section-group",
        className: "draft-section-group"
      });
    }
    const [title, body] = block.entry || [];
    return `
      <div class="draft-section-editor">
        <span>${escapeHtml(title)}</span>
        <input type="hidden" data-section-title="${escapeHtml(title)}" value="${escapeHtml(formatEditorText(body))}" />
        ${String(body || "").trim() ? "" : `<div class="muted draft-empty-section-hint">暂无可确认内容，发布时不会写入占位文本。</div>`}
        <div class="section-rich-editor-shell" data-section-editor-title="${escapeHtml(title)}" tabindex="0"></div>
      </div>
    `;
  }

  function renderDraftSourceLinks({ draftPages = [], escapeHtml, formatRichText, excerpt }) {
    if (!draftPages.length) return "";
    return `
      <div class="draft-source-links">
        <strong>互联网搜索来源</strong>
        ${draftPages.map((page, index) => `
          <div class="draft-source-link">
            <a href="${escapeHtml(page.url)}" target="_blank" rel="noreferrer">[${index + 1}] ${escapeHtml(page.title || page.url)}</a>
            <p class="muted">${page.intent ? `${escapeHtml(page.intent)} · ` : ""}${page.query ? `搜索词：${escapeHtml(page.query)} · ` : ""}${escapeHtml(page.url)} · ${page.hasRawText ? "已记录网页正文，可用于正文" : page.searchSummary ? "搜索摘要，仅供核验，不写入正文事实" : "仅记录 URL"}</p>
            ${page.rawText ? `<div class="rich-text compact-rich-text">${formatRichText(excerpt(page.rawText, 220))}</div>` : ""}
            ${page.searchSummary ? `<div class="rich-text compact-rich-text">${formatRichText(excerpt(page.searchSummary, 220))}</div>` : ""}
          </div>
        `).join("")}
      </div>
    `;
  }

  function renderReviewCard({ item, ingestPending, selectedId, escapeHtml, formatDisplayTimestamp }) {
    if (ingestPending && item.id === ingestPending.id) {
      return `
        <button class="draft-card pending ${item.id === selectedId ? "active" : ""}" type="button" data-draft="${item.id}">
          <h4>${escapeHtml(item.title)}</h4>
          <div class="entry-meta">
            <span>处理中</span>
            <span>${escapeHtml(item.channel)}</span>
            <span>${escapeHtml(formatDisplayTimestamp(item.startedAt) || "")}</span>
          </div>
        </button>
      `;
    }
    if (item.reviewItemKind === "person_duplicate_review") {
      const confidence = Number(item.decision?.confidence || 0);
      const name = item.left?.title && item.left?.title === item.right?.title
        ? item.left.title
        : [item.left?.title, item.right?.title].filter(Boolean).join(" / ");
      const companyLine = [item.left?.companies?.[0], item.right?.companies?.[0]].filter(Boolean).join(" vs ");
      return `
        <button class="draft-card ${item.id === selectedId ? "active" : ""}" type="button" data-draft="${item.id}">
          <h4>${escapeHtml(name || "人物去重审核")}</h4>
          <div class="entry-meta">
            <span>人物去重</span>
            <span>置信度 ${escapeHtml(confidence.toFixed(2))}</span>
            <span>${escapeHtml(companyLine || "待人工判断")}</span>
          </div>
        </button>
      `;
    }
    return `
      <button class="draft-card ${item.id === selectedId ? "active" : ""}" type="button" data-draft="${item.id}">
        <h4>${escapeHtml(item.title)}</h4>
        <div class="entry-meta">
          <span>${escapeHtml(item.type)}</span>
          <span>${escapeHtml(item.confidence)}</span>
          <span>${escapeHtml(formatDisplayTimestamp(item.createdAt) || "")}</span>
        </div>
      </button>
    `;
  }

  function resolveModule(path, globalName) {
    if (typeof require === "function") return require(path);
    return global[globalName];
  }

  global.WikiReviewView = {
    renderDraftsView,
    renderPendingDraft: pendingView.renderPendingDraft,
    renderBackendProgress: pendingView.renderBackendProgress,
    renderUpdateLog: updateLogView.renderUpdateLog,
    draftPublicPages: reviewModel.draftPublicPages,
    renderDraftQuality: qualityView.renderDraftQuality
  };
})(typeof window !== "undefined" ? window : globalThis);
