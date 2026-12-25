(function initWikiEntrySourceSimilarityReferenceDecorator(global) {
  function decorate(entrySourceView, {
    getSimilarityReferences = () => [],
    escapeHtml = (value) => String(value || ""),
    shortSourceTitle = (value) => String(value || "")
  } = {}) {
    if (!entrySourceView?.renderEntryReferences) return entrySourceView;
    return {
      ...entrySourceView,
      renderEntryReferences(entry) {
        entrySourceView.renderEntryReferences(entry);
        appendSimilarityReferences(entry, {
          getSimilarityReferences,
          escapeHtml,
          shortSourceTitle
        });
      }
    };
  }

  function appendSimilarityReferences(entry, {
    documentRef = global.document,
    getSimilarityReferences = () => [],
    escapeHtml = (value) => String(value || ""),
    shortSourceTitle = (value) => String(value || "")
  } = {}) {
    const values = getSimilarityReferences(entry);
    const references = (Array.isArray(values) ? values : [])
      .filter((item) => /^https?:\/\//i.test(String(item?.url || "")));
    const trace = documentRef?.querySelector?.("#entryTrace .entry-trace-section");
    if (!trace) return false;
    trace.querySelector?.(".similarity-reference-list")?.remove?.();
    if (!references.length) return false;
    trace.insertAdjacentHTML("beforeend", renderSimilarityReferences(references, {
      escapeHtml,
      shortSourceTitle
    }));
    return true;
  }

  function renderSimilarityReferences(references = [], {
    escapeHtml = (value) => String(value || ""),
    shortSourceTitle = (value) => String(value || "")
  } = {}) {
    return `
      <div class="similarity-reference-list" aria-label="相似公司引用依据">
        <h4>相似公司引用依据</h4>
        <p class="muted">推荐仅使用下列可打开来源核验目标公司与候选公司的行业、产品或竞争关系。</p>
        <ul>
          ${references.map((reference) => `
            <li>
              <strong>${escapeHtml(reference.companyTitle || "公司")}</strong>
              <a href="${escapeHtml(reference.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(shortSourceTitle(reference.title || reference.url))}</a>
            </li>
          `).join("")}
        </ul>
      </div>
    `;
  }

  const api = { appendSimilarityReferences, decorate, renderSimilarityReferences };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntrySourceSimilarityReferenceDecorator = api;
})(typeof window !== "undefined" ? window : globalThis);
