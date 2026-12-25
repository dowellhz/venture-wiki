(function initWikiEntrySourceView(global) {
  const support = typeof require === "function" ? require("./entry-source-view-support.js") : global.WikiEntrySourceViewSupport;
  const {
    regenerateActionLabel, shortSourceTitle, sortEntriesForReferenceCode, isUsCompanyEntry,
    entryReferencePrefix, entrySourceOrdinal, renderCitationReference, dedupeSourceRows,
    formatSourceDateLabel, usCompanyReferenceEntries
  } = support;
  const sourceProcessingTraceView = typeof require === "function"
    ? require("./source-processing-trace-view.js")
    : global.WikiSourceProcessingTraceView;

  function create(deps = {}) {
    const {
      $ = () => null,
      getState = () => ({}),
      entryDetailViewModel,
      escapeHtml = (value) => String(value || ""),
      formatSourceTimestamp = (value) => String(value || ""),
      shortenCitationUrl = (value) => String(value || ""),
      renderCitationRef = null,
      shouldShowIgnoreSourceWarning = () => false,
      sourceRowAnchor = (code) => `source-${String(code || "")}`,
      ensureEntryDetailHydrated = () => "idle",
      isReadOnlyResearchReport = () => false,
      updateRegenerateButtonState = () => {},
      getActiveEntrySourceType = () => "all"
    } = deps;

    function state() {
      const value = getState();
      return value && typeof value === "object" ? value : {};
    }

    function renderEntryReferences(entry) {
      const sourceHydration = ensureEntryDetailHydrated(entry);
      const { sourceRows, tabs, filteredSourceRows: filteredRows } = entryDetailViewModel.getEntryDetailState();
      const isLoadingSources = sourceHydration === "loading" && sourceRows.length === 0;
      const sourceError = sourceHydration === "error" && sourceRows.length === 0;
      const readOnlyReport = isReadOnlyResearchReport(entry);
      const entryCode = filteredRows.length ? entryReferenceCode(entry) : "";
      const sourceProcessingAttempts = entryDetailViewModel.getCachedEntryDetail?.(entry.id)?.sourceProcessingAttempts || [];
      $("#entryTrace").innerHTML = `
        <section class="panel entry-trace-section${readOnlyReport ? " research-report-trace" : ""}">
          <div class="panel-head">
            <h3>引用来源</h3>
            <span class="count-pill">${sourceRows.length}</span>
          </div>
          ${renderEntrySourceTabs(tabs)}
          ${filteredRows.length ? `
            <div class="source-table-wrap">
              <table class="source-table">
                <thead>
                  <tr>
                    <th>编号</th>
                    <th>来源</th>
                    <th>引用源</th>
                    <th>时间</th>
                    ${readOnlyReport ? "" : "<th>操作</th>"}
                  </tr>
                </thead>
                <tbody>
                  ${filteredRows.map((row) => renderEntrySourceRow(entry, row, { readOnly: readOnlyReport, entryCode })).join("")}
                </tbody>
              </table>
            </div>
          ` : `<p class="empty">${isLoadingSources ? "正在加载引用来源..." : (sourceError ? "引用来源加载失败，请刷新后重试。" : "该条目还没有引用来源。")}</p>`}
          ${sourceProcessingTraceView?.render?.(sourceProcessingAttempts, {
            escapeHtml,
            formatTime: formatSourceTimestamp,
            retryAttributes: () => `data-regenerate-entry="${escapeHtml(entry.id)}"`
          }) || ""}
          ${readOnlyReport ? "" : renderEntrySourceForm(entry)}
          ${readOnlyReport ? "" : `<div class="entry-bottom-actions">
            <button class="entry-action-button regenerate-action" type="button" data-regenerate-entry="${escapeHtml(entry.id)}" disabled>${escapeHtml(regenerateActionLabel(entry))}</button>
          </div>`}
        </section>
      `;
      if (!readOnlyReport) updateRegenerateButtonState(entry.id);
    }

    function renderEntrySourceTabs(tabs) {
      const activeType = getActiveEntrySourceType();
      if (tabs.length <= 1) return "";
      return [
        '<div class="entry-source-tabs" role="tablist" aria-label="来源类型">',
        ...tabs.map((tab) => [
          '<button class="entry-source-tab ', tab.key === activeType ? 'active' : '', '" type="button" role="tab" aria-selected="', tab.key === activeType ? 'true' : 'false', '" data-entry-source-type="', escapeHtml(tab.key), '">',
          '<span>', escapeHtml(tab.label), '</span>',
          '<strong>', tab.count, '</strong>',
          '</button>'
        ].join("")),
        '</div>'
      ].join("");
    }

    function renderEntrySourceRow(entry, row, options = {}) {
      const { source, ref } = row;
      const readOnly = Boolean(options.readOnly);
      const title = ref?.sourceTitle || source.title;
      const displayTitle = shortSourceTitle(title || "来源");
      const summary = ref?.summary || source.summary || "";
      const showIgnoreWarning = shouldShowIgnoreSourceWarning(source, summary);
      const code = sourceReferenceCode(entry, source, ref, options.entryCode);
      return `
        <tr id="${escapeHtml(sourceRowAnchor(code))}">
          <td class="source-index">${escapeHtml(code)}</td>
          <td>
            <span class="muted" title="${escapeHtml(title || "来源")}">${escapeHtml(displayTitle)}</span>
          </td>
          <td>
            <div class="citation-ref-list">
              ${ref ? renderCitationRefSafe(ref) : `<span class="muted">暂无可打开的文件或 URL</span>`}
            </div>
          </td>
          <td>${escapeHtml(formatSourceDateLabel(formatSourceTimestamp(source.createdAt)))}</td>
          ${readOnly ? "" : `<td class="source-action-cell">
            ${showIgnoreWarning ? `<button class="ghost-button compact-button" type="button" data-ignore-source-warning="${escapeHtml(entry.id)}" data-source-id="${escapeHtml(source.id)}">忽略警告</button>` : ""}
            <button class="ghost-button compact-button source-remove-button" type="button" data-remove-entry-ref="${escapeHtml(entry.id)}" data-source-id="${escapeHtml(source.id)}" data-ref-kind="${escapeHtml(ref?.kind || "source")}" data-ref-index="${escapeHtml(ref?.index ?? -1)}">删除</button>
          </td>`}
        </tr>
      `;
    }

    function renderCitationRefSafe(ref) {
      return renderCitationReference(ref, { renderCitationRef, escapeHtml, shortenCitationUrl });
    }

    function renderEntrySourceChips(entry, options = {}) {
      const rows = entryDetailViewModel.getEntrySourceRows(entry).filter((row) => row.ref);
      if (!rows.length) return "";
      const entryCode = entryReferenceCode(entry);
      const limit = Number.isFinite(Number(options.limit)) ? Math.max(1, Number(options.limit)) : 5;
      const uniqueRows = dedupeEntrySourceRows(entry, rows, entryCode).slice(0, limit);
      if (!uniqueRows.length) return "";
      const hidden = Math.max(0, rows.length - uniqueRows.length);
      return `
        <div class="entry-inline-sources" aria-label="引用来源">
          <span>来源概览</span>
          ${uniqueRows.map((row) => {
            const code = sourceReferenceCode(entry, row.source, row.ref, entryCode);
            return `<a href="#${escapeHtml(sourceRowAnchor(code))}" title="${escapeHtml(row.ref?.href || row.ref?.label || row.ref?.sourceTitle || row.source?.title || code)}">${escapeHtml(code)}</a>`;
          }).join("")}
          ${hidden ? `<em>等 ${hidden + uniqueRows.length} 个</em>` : ""}
        </div>
      `;
    }

    function dedupeEntrySourceRows(entry, rows = [], entryCode = entryReferenceCode(entry)) {
      return dedupeSourceRows(entry, rows, (item, source, ref) => sourceReferenceCode(item, source, ref, entryCode));
    }

    function sourceReferenceCode(entry, source, ref, entryCode = entryReferenceCode(entry)) {
      const sourceNo = entrySourceOrdinal(entry, source);
      if (isUsCompanyEntry(entry)) return `${entryCode}-${sourceNo || 0}`;
      const sourceCode = `${entryCode}-${String(sourceNo || 0).padStart(2, "0")}`;
      if (ref?.kind === "url" && Number.isInteger(ref.index) && ref.index >= 0) return `${sourceCode}-P${ref.index + 1}`;
      if (ref?.kind === "file") return `${sourceCode}-F`;
      return sourceCode;
    }

    function entryReferenceCode(entry) {
      if (isUsCompanyEntry(entry)) {
        const explicit = String(entry.usCompanyReferenceCode || entry.referenceCode || entry.usCompanyRadar?.referenceCode || "").trim();
        if (/^US\d{3}$/i.test(explicit)) return explicit.toUpperCase();
        const entries = usCompanyReferenceEntries(state(), entry)
          .sort(sortEntriesForReferenceCode);
        const index = entries.findIndex((item) => item.id === entry?.id);
        const number = index >= 0 ? index + 1 : 0;
        return `US${String(number).padStart(3, "0")}`;
      }
      const type = String(entry?.type || "").trim();
      const prefix = entryReferencePrefix(type);
      const entries = (state().entries || [])
        .filter((item) => String(item?.type || "").trim() === type)
        .filter((item) => !(type === "公司" && isUsCompanyEntry(item)))
        .slice()
        .sort(sortEntriesForReferenceCode);
      const index = entries.findIndex((item) => item.id === entry?.id);
      const number = index >= 0 ? index + 1 : 0;
      return `${prefix}${String(number).padStart(3, "0")}`;
    }

    function renderEntrySourceForm(entry) {
      const pendingUrls = entryDetailViewModel.getPendingSourceUrls(entry.id);
      return `
        <div class="entry-source-form">
          <h4>添加引用源</h4>
          <div class="entry-source-add-grid" data-entry-source-form="${escapeHtml(entry.id)}">
            <div class="entry-source-add-panel">
              <strong>网址来源</strong>
              <div class="entry-source-list" data-source-url-list="${escapeHtml(entry.id)}">
                ${renderEntrySourceUrlInputs(entry.id, pendingUrls)}
              </div>
            </div>
            <div class="entry-source-add-panel">
              <strong>文件来源</strong>
              <div class="entry-source-list" data-source-file-list="${escapeHtml(entry.id)}">
                <label>
                  上传文件
                  <input type="file" data-source-file-input="${escapeHtml(entry.id)}" accept=".txt,.md,.markdown,.csv,.json,.pdf,.doc,.docx,.rtf,.odt,.pptx,.xlsx,.html,.htm,text/*,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />
                </label>
              </div>
            </div>
          </div>
          <p class="muted">${escapeHtml(entry?.type === "人物"
            ? "可以添加多个 URL 和多个文本文件。填写完成后点击下方“提交人物来源”，系统会把新增来源写入人物证据并抽取候选事实。"
            : "可以添加多个 URL 和多个文本文件。填写完成后点击下方“重新生成草稿”，系统会合并 URL、上传文件和当前条目已有数据交给 AI 处理。")}</p>
        </div>
      `;
    }

    function renderEntrySourceUrlInputs(entryId, urls = []) {
      const values = [...urls, ""];
      return values.map((value) => `
        <label>
          来源 URL
          <input data-source-url-input="${escapeHtml(entryId)}" placeholder="https://..." value="${escapeHtml(value)}" />
        </label>
      `).join("");
    }

    return {
      renderEntryReferences,
      renderEntrySourceTabs,
      renderEntrySourceRow,
      renderCitationRef: renderCitationRefSafe,
      shortSourceTitle,
      renderEntrySourceChips,
      dedupeEntrySourceRows,
      sourceReferenceCode,
      entryReferenceCode,
      entryReferencePrefix,
      entrySourceOrdinal,
      renderEntrySourceForm,
      renderEntrySourceUrlInputs
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntrySourceView = api;
})(typeof window !== "undefined" ? window : globalThis);
