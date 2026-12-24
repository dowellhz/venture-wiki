(function initWikiEntrySourceViewSupport(global) {
  const regenerateActionLabel = (entry = {}) => entry?.type === "人物" ? "提交人物来源" : "重新生成草稿";
  function shortSourceTitle(value, maxLength = 42) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    if (text.length <= maxLength) return text;
    const clipped = text.slice(0, maxLength);
    const breakAt = Math.max(clipped.lastIndexOf("。"), clipped.lastIndexOf("；"), clipped.lastIndexOf(";"), clipped.lastIndexOf("，"), clipped.lastIndexOf(","));
    return `${(breakAt >= 16 ? clipped.slice(0, breakAt) : clipped).trim()}...`;
  }
  const sortEntriesForReferenceCode = (a = {}, b = {}) => String(a.id || "").localeCompare(String(b.id || ""))
    || String(a.title || "").localeCompare(String(b.title || ""), "zh-Hans-CN");
  function isUsCompanyEntry(entry = {}) {
    if (String(entry?.type || "").trim() !== "公司") return false;
    const marker = [
      entry.origin, entry.jobOrigin, entry.channel, entry.sourceType, entry.uploader,
      entry.usCompanyRadar?.source, entry.usCompanyRadar?.candidateId,
      ...(Array.isArray(entry.tags) ? entry.tags : []),
      ...(Array.isArray(entry.sourceIds) ? entry.sourceIds : [])
    ].map((value) => String(value || "").trim()).filter(Boolean).join(" ");
    return /us_company_radar|US雷达|US公司雷达|\bUS\b/.test(marker);
  }
  const entryReferencePrefix = (type) => ({ 公司: "C", 人物: "P", 行业: "I", 政策法规: "R", 内部项目: "J" })[type] || "E";
  function entrySourceOrdinal(entry, source) {
    const index = (entry?.sourceIds || []).findIndex((id) => id === source?.id);
    return index >= 0 ? index + 1 : 0;
  }
  function renderCitationReference(ref, { renderCitationRef, escapeHtml, shortenCitationUrl }) {
    if (typeof renderCitationRef === "function") return renderCitationRef(ref);
    if (ref.kind === "url") return `<a class="citation-ref" href="${escapeHtml(ref.href)}" target="_blank" rel="noreferrer" title="${escapeHtml(ref.href)}">${escapeHtml(shortenCitationUrl(ref.href))}</a>`;
    if (ref.kind === "file") return `<a class="citation-ref" href="${escapeHtml(ref.href)}" download>${escapeHtml(ref.label)}</a>`;
    return `<span class="citation-ref muted">${escapeHtml(ref.label)}</span>`;
  }
  function dedupeSourceRows(entry, rows, sourceReferenceCode) {
    const seen = new Set();
    return rows.filter((row) => {
      const code = sourceReferenceCode(entry, row.source, row.ref);
      const key = `${code}|${row.ref?.href || row.ref?.label || row.source?.id || ""}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  function formatSourceDateLabel(value = "") {
    const text = String(value || "").trim();
    if (!text) return "";
    const match = text.match(/\b(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?\b/);
    if (!match) return text.split(/[T\s]/)[0];
    return `${match[1]}-${String(match[2]).padStart(2, "0")}-${String(match[3]).padStart(2, "0")}`;
  }
  function usCompanyReferenceEntries(currentState = {}, currentEntry = {}) {
    const byId = new Map();
    const add = (entry) => {
      if (entry?.id) byId.set(String(entry.id), entry);
    };
    for (const entry of currentState.entries || []) {
      if (isUsCompanyEntry(entry)) add(entry);
    }
    for (const ref of currentState.usCompanyEntries || []) {
      const data = ref?.data && typeof ref.data === "object" ? ref.data : {};
      const id = ref?.entryId || ref?.id || data.id || data.legacyEntryId || "";
      if (!id) continue;
      add({
        ...data,
        id,
        title: ref.title || data.title || "",
        type: data.type || "公司",
        tags: Array.from(new Set(["US", "US雷达", ...(Array.isArray(data.tags) ? data.tags : [])])),
        origin: data.origin || "us_company_radar",
        channel: data.channel || "US雷达",
        sourceType: data.sourceType || "US公司雷达"
      });
    }
    if (isUsCompanyEntry(currentEntry)) add(currentEntry);
    return Array.from(byId.values());
  }
  const api = {
    regenerateActionLabel, shortSourceTitle, sortEntriesForReferenceCode, isUsCompanyEntry,
    entryReferencePrefix, entrySourceOrdinal, renderCitationReference, dedupeSourceRows,
    formatSourceDateLabel, usCompanyReferenceEntries
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntrySourceViewSupport = api;
})(typeof window !== "undefined" ? window : globalThis);
