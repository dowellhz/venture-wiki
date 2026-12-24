(function initWikiEntryEvidenceSourceMatcher(global) {
  function matchSavedEvidenceSourceRow({ evidence = {}, sourceRows = [] } = {}) {
    const candidates = candidateSourceRowsForEvidence(evidence, sourceRows);
    const evidenceUrl = normalizeEvidenceUrl(evidence.url || evidence.sourceUrl || evidence.href || evidence.sourcePath);
    return (evidenceUrl ? candidates.find((item) => normalizeEvidenceUrl(item?.ref?.href || item?.ref?.url || item?.source?.url || item?.source?.path) === evidenceUrl) : null)
      || matchByText(evidence, candidates)
      || candidates[0]
      || sourceRows.find((item) => item?.source?.title && item.source.title === evidence.sourceTitle)
      || null;
  }

  function candidateSourceRowsForEvidence(evidence = {}, sourceRows = []) {
    const bySourceId = sourceRows.filter((item) => item?.source?.id && item.source.id === evidence.sourceId);
    if (bySourceId.length) return bySourceId;
    const byTitle = sourceRows.filter((item) => {
      const title = String(item?.ref?.sourceTitle || item?.source?.title || "").trim();
      return title && title === evidence.sourceTitle;
    });
    return byTitle.length ? byTitle : sourceRows;
  }

  function matchByText(evidence = {}, sourceRows = []) {
    const needle = normalizeEvidenceText(evidence.quote || evidence.claim || "");
    if (!needle || needle.length < 8) return null;
    return sourceRows.find((item) => {
      const haystack = normalizeEvidenceText([
        item?.ref?.summary,
        item?.ref?.label,
        item?.ref?.sourceTitle,
        item?.source?.summary,
        item?.source?.title
      ].filter(Boolean).join(" "));
      return haystack && (haystack.includes(needle.slice(0, 80)) || needle.includes(haystack.slice(0, 80)));
    }) || null;
  }

  function normalizeEvidenceUrl(value = "") {
    const raw = String(value || "").trim();
    if (!raw || !/^https?:\/\//i.test(raw)) return "";
    try {
      const url = new URL(raw);
      ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "spm", "scm"].forEach((key) => url.searchParams.delete(key));
      url.hash = "";
      return url.toString().replace(/\/+$/, "").toLowerCase();
    } catch {
      return raw.replace(/\/+$/, "").toLowerCase();
    }
  }

  function normalizeEvidenceText(value = "") {
    return String(value || "")
      .replace(/[^\u4e00-\u9fa5A-Za-z0-9.%-]+/g, "")
      .toLowerCase()
      .trim();
  }

  const api = { matchSavedEvidenceSourceRow };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryEvidenceSourceMatcher = api;
})(typeof window !== "undefined" ? window : globalThis);
