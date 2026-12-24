(function initWikiUsCompanyViewDetailSources(global) {
  const shared = global.WikiUsCompanyViewShared || (typeof require !== "undefined" ? require("./view-shared.js") : {});
  const { shortUrl } = shared;
  const sourceSupport = global.WikiEntrySourceViewSupport || (typeof require !== "undefined" ? require("../entry-source-view-support.js") : {});
  const { formatSourceDateLabel = (value) => String(value || "") } = sourceSupport;
  const traceView = global.WikiSourceProcessingTraceView || (typeof require !== "undefined" ? require("../source-processing-trace-view.js") : {});

  function appendUsCompanyIndependentSources(html = "", entry = {}, sources = [], options = {}) {
    const article = String(html || "");
    const sourceSection = renderUsCompanyIndependentReferences(entry, sources, options);
    if (!sourceSection) return article;
    const closeIndex = article.lastIndexOf("</article>");
    if (closeIndex < 0) return `${article}${sourceSection}`;
    return `${article.slice(0, closeIndex)}${sourceSection}${article.slice(closeIndex)}`;
  }

  function renderUsCompanyIndependentReferences(entry = {}, sources = [], options = {}) {
    const {
      escapeHtml,
      formatAuditTime = (value) => String(value || ""),
      sourceProcessingAttempts = []
    } = options;
    const sourceRows = buildUsCompanyIndependentSourceRows(entry, sources);
    const companyId = entry.companyId || entry.id || "";
    return `
      <section class="panel entry-trace-section us-entry-trace-section" id="entry-us-sources">
        <div class="panel-head">
          <h3>引用来源</h3>
          <span class="count-pill">${sourceRows.length}</span>
        </div>
        ${sourceRows.length ? `
          <div class="source-table-wrap">
            <table class="source-table">
              <thead>
                <tr>
                  <th>编号</th>
                  <th>来源</th>
                  <th>引用源</th>
                  <th>时间</th>
                </tr>
              </thead>
              <tbody>
                ${sourceRows.map((row, index) => renderUsCompanyIndependentSourceRow(entry, row, index, escapeHtml, formatAuditTime)).join("")}
              </tbody>
            </table>
          </div>
        ` : `<p class="empty">该条目还没有引用来源。</p>`}
        ${traceView.render?.(sourceProcessingAttempts, {
          escapeHtml,
          formatTime: formatAuditTime,
          retryAttributes: (attempt) => `data-us-company-source-retry="${escapeHtml(companyId)}" data-source-url="${escapeHtml(attempt.url || "")}"`
        }) || ""}
        ${renderUsCompanySourceSupplementForm(companyId, escapeHtml)}
      </section>
    `;
  }

  function renderUsCompanySourceSupplementForm(companyId = "", escapeHtml) {
    if (!companyId) return "";
    return `
      <div class="us-company-source-supplement">
        <textarea rows="2" data-us-company-source-urls="${escapeHtml(companyId)}" placeholder="补充公开网页 URL，每行一个，最多 5 个"></textarea>
        <button class="ghost-button compact-button" type="button" data-us-company-source-submit="${escapeHtml(companyId)}">抓取、核验并更新档案</button>
        <p>仅与当前公司匹配的来源会写入档案。中断后可使用相同 URL 续跑。
          <a href="/api/us-company/radar/draft?kind=supplement&amp;id=${encodeURIComponent(companyId)}" target="_blank" rel="noopener">查看已保存的生成草稿</a></p>
      </div>
    `;
  }

  function buildUsCompanyIndependentSourceRows(entry = {}, sources = []) {
    const list = Array.isArray(sources) ? sources.filter((source) => source?.id || source?.url || source?.sourceUrl || source?.sourcePath || source?.title) : [];
    return list.map((source, index) => ({
      source,
      ref: buildUsCompanyIndependentSourceRef(source, index),
      code: usCompanySourceReferenceCode(entry, source, index)
    }));
  }

  function buildUsCompanyIndependentSourceRef(source = {}, index = 0) {
    const href = source.url || source.sourceUrl || source.sourcePath || "";
    const label = source.title || source.sourceTitle || href || source.id || "US 来源";
    if (href) {
      const kind = String(href).startsWith("http://") || String(href).startsWith("https://") ? "url" : "file";
      return { kind, href, label, sourceTitle: label, index };
    }
    return { kind: "source", label, sourceTitle: label, index };
  }

  function renderUsCompanyIndependentSourceRow(entry = {}, row = {}, index = 0, escapeHtml, formatAuditTime) {
    const { source = {}, ref = {}, code = "" } = row;
    const title = ref.sourceTitle || source.title || source.sourceTitle || "来源";
    const displayTitle = shortUsCompanySourceTitle(title || "来源");
    return `
      <tr id="${escapeHtml(usCompanySourceRowAnchor(code))}">
        <td class="source-index">${escapeHtml(code || usCompanySourceReferenceCode(entry, source, index))}</td>
        <td>
          <span class="muted" title="${escapeHtml(title || "来源")}">${escapeHtml(displayTitle)}</span>
        </td>
        <td>
          <div class="citation-ref-list">
            ${renderUsCompanyCitationRef(ref, escapeHtml)}
          </div>
        </td>
        <td>${escapeHtml(formatSourceDateLabel(formatAuditTime(source.createdAt || source.updatedAt || source.fetchedAt || "")))}</td>
      </tr>
    `;
  }

  function renderUsCompanyCitationRef(ref = {}, escapeHtml) {
    if (ref.kind === "url") return `<a class="citation-ref" href="${escapeHtml(ref.href)}" target="_blank" rel="noreferrer" title="${escapeHtml(ref.href)}">${escapeHtml(shortUrl(ref.href))}</a>`;
    if (ref.kind === "file") return `<a class="citation-ref" href="${escapeHtml(ref.href)}" download>${escapeHtml(ref.label)}</a>`;
    return `<span class="citation-ref muted">${escapeHtml(ref.label || "暂无可打开的文件或 URL")}</span>`;
  }

  function shortUsCompanySourceTitle(value, maxLength = 42) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    if (text.length <= maxLength) return text;
    const clipped = text.slice(0, maxLength);
    const breakAt = Math.max(clipped.lastIndexOf("。"), clipped.lastIndexOf("；"), clipped.lastIndexOf(";"), clipped.lastIndexOf("，"), clipped.lastIndexOf(","));
    const body = breakAt >= 16 ? clipped.slice(0, breakAt) : clipped;
    return `${body.trim()}...`;
  }

  function usCompanySourceReferenceCode(entry = {}, source = {}, index = 0) {
    const entryCode = usCompanyEntryReferenceCode(entry);
    const sourceNo = usCompanyEntrySourceOrdinal(entry, source, index);
    return `${entryCode}-${sourceNo || 0}`;
  }

  function usCompanyEntryReferenceCode(entry = {}) {
    const explicit = String(entry.usCompanyReferenceCode || entry.referenceCode || entry.usCompanyRadar?.referenceCode || "").trim();
    if (/^US\d{3}$/i.test(explicit)) return explicit.toUpperCase();
    return "US000";
  }

  function usCompanyEntrySourceOrdinal(entry = {}, source = {}, index = 0) {
    const ids = Array.isArray(entry.sourceIds) ? entry.sourceIds : [];
    const sourceId = source?.id || source?.sourceId || "";
    const sourceIndex = ids.findIndex((id) => String(id || "") === String(sourceId || ""));
    return sourceIndex >= 0 ? sourceIndex + 1 : index + 1;
  }

  function usCompanySourceRowAnchor(code = "") {
    return `source-${String(code || "")}`;
  }

  const api = {
    appendUsCompanyIndependentSources,
    renderUsCompanySourceSupplementForm
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyViewDetailSources = api;
})(typeof window !== "undefined" ? window : globalThis);
