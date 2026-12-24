(function initWikiEntrySharedModel(global) {
  function create(deps = {}) {
    const {
      getState = () => ({}),
      buildEntrySourceRows = () => [],
      sourceReferenceCode = () => "",
      sourceArchiveUrl = () => "",
      browserFileDownloadUrl = () => "",
      companyNameNormalizer = resolveCompanyNameNormalizer(global)
    } = deps;

    function state() {
      const value = getState();
      return value && typeof value === "object" ? value : {};
    }

    function parseCompanyAliases(value) {
      const values = Array.isArray(value) ? value : String(value || "").split(/[、,，;；\n\r/｜|]/);
      return Array.from(new Set(values
        .map((item) => String(item || "").trim())
        .filter(Boolean)));
    }

    function formatCompanyAliases(entry) {
      return parseCompanyAliases(entry?.companyAliases || "").join("、");
    }

    function formatCompanyAliasesForEdit(entry) {
      return parseCompanyAliases(entry?.companyAliases || "").join("\n");
    }

    function normalizeCompanyLookupName(value) {
      return companyNameNormalizer.normalizeEntryCompanyLookupName(value);
    }

    function normalizeResearchReportBody(entry, body) {
      if (!isReadOnlyResearchReport(entry)) return body;
      const title = escapeRegExp(String(entry?.title || "").trim());
      let text = selectFinalResearchReportSegment(String(body || "")).trim();
      if (title) text = text.replace(new RegExp(`^#{1,2}\\s*${title}\\s*(?:研究报告)?\\s*\\n+`, "i"), "");
      text = text
        .replace(/^#{1,3}\s*研究报告\s*\n+/i, "")
        .replace(/^#{1,3}\s*摘要\s*\n+/i, "")
        .trim();
      if (title) text = text.replace(new RegExp(`^#{1,3}\\s*${title}\\s*(?:研究报告)?\\s*\\n+`, "i"), "").trim();
      return text;
    }

    function selectFinalResearchReportSegment(body) {
      const text = String(body || "").trim();
      const matches = Array.from(text.matchAll(/^#{1,6}\s*摘要\s*$/gm));
      if (matches.length <= 1) return text;
      return text.slice(matches[matches.length - 1].index).trim();
    }

    function escapeRegExp(value) {
      return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    function isReadOnlyResearchReport(entry) {
      return isMarkdownReportEntry(entry);
    }

    function isMarkdownReportEntry(entry = {}) {
      return ["行业", "速递"].includes(entry?.type) && (entry?.renderMode === "markdown" || entry?.renderMode == null || entry?.renderMode === "");
    }

    function isAutoLinkedStockCode(label, href) {
      const code = String(label || "").trim();
      if (!/^(?:\d{6}\.(?:SH|SZ|BJ)|\d{4,5}\.HK|[A-Z]{1,6}\.(?:O|N|NYSE|NASDAQ))$/i.test(code)) return false;
      const normalizedHref = String(href || "").replace(/^https?:\/\//i, "").replace(/\/$/, "").toLowerCase();
      return normalizedHref === code.toLowerCase();
    }

    function dedupeEntrySourceRows(entry, rows = []) {
      const seen = new Set();
      return rows.filter((row) => {
        const code = sourceReferenceCode(entry, row.source, row.ref);
        const key = `${code}|${row.ref?.href || row.ref?.label || row.source?.id || ""}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }

    function sourceRowAnchor(code) {
      return `source-${String(code || "").replace(/[^A-Za-z0-9_-]+/g, "-")}`;
    }

    function shouldShowIgnoreSourceWarning(source, summary = "") {
      const text = [source?.verified, source?.summary, summary].filter(Boolean).join(" ");
      return /不(?:是|属于)当前条目|疑似属于|停止合并|避免污染|公司不匹配|归属警告/.test(text);
    }

    function firstHttpUrl(...values) {
      return values.map((value) => String(value || "").trim()).find((value) => isHttpUrl(value)) || "";
    }

    function isHttpUrl(value) {
      return /^https?:\/\/\S+$/i.test(String(value || "").trim());
    }

    function citationDisplayUrl(item = {}) {
      const direct = firstHttpUrl(item.url, item.sourceUrl, item.href, item.link);
      if (direct) return direct;
      const source = (state().sources || []).find((sourceItem) => sourceItem.id === item.sourceId);
      if (!source) return "";
      const sourceTitle = String(item.sourceTitle || item.title || "");
      const pages = Array.isArray(source.publicPages) ? source.publicPages : [];
      const titleMatched = pages.find((page) => isHttpUrl(page.url) && sourceTitle && sourceTitle.includes(String(page.title || "")));
      return titleMatched?.url || pages.find((page) => isHttpUrl(page.url))?.url || (isHttpUrl(source.path) ? source.path : "");
    }

    function sourceArchiveRelativeFile(markdownPath) {
      const value = String(markdownPath || "").replace(/\\/g, "/").trim();
      if (!value) return "";
      const marker = "/data/materials/";
      const markerIndex = value.indexOf(marker);
      const relative = markerIndex >= 0 ? value.slice(markerIndex + marker.length) : value;
      const parts = relative.split("/").filter(Boolean);
      const sourceIndex = parts.findIndex((part) => /^src_/i.test(part));
      const fileParts = sourceIndex >= 0 ? parts.slice(sourceIndex + 1) : parts;
      const file = fileParts.join("/");
      if (!file || file.includes("..")) return "";
      return file.endsWith(".txt") ? file.replace(/\.txt$/, ".md") : file;
    }

    function browserFileDownloadUrlForSource(source) {
      return browserFileDownloadUrl(source);
    }

    function entryDetailModelDeps(entry = null) {
      return {
        isHttpUrl,
        sourceArchiveUrl,
        browserFileDownloadUrl: browserFileDownloadUrlForSource,
        entryTitle: entry?.title || "",
        referenceText: buildEntryReferenceText(entry)
      };
    }

    function buildEntryReferenceText(entry = null) {
      if (!entry) return "";
      return [
        entry.title,
        entry.summary,
        entry.type === "人物" ? entry.personProfile?.profileText : entry.companyIntro,
        ...Object.entries(entry.sections || {}).flatMap(([title, value]) => [title, value])
      ].filter(Boolean).join("\n");
    }

    function matchingEntryQaSourceRow(entry, source, item = {}) {
      const url = firstHttpUrl(item.url, item.sourceUrl, item.href, item.link);
      const rows = buildEntrySourceRows([source], entry);
      if (!url) return rows[0] || null;
      return rows.find((row) => firstHttpUrl(row.ref?.href, row.ref?.url) === url) || rows[0] || null;
    }

    function entryQaCitationCode(entry, item = {}) {
      if (!entry || !item.sourceId) return item.id || "来源";
      const source = (state().sources || []).find((sourceItem) => sourceItem.id === item.sourceId);
      if (!source) return item.id || "来源";
      const row = matchingEntryQaSourceRow(entry, source, item);
      return sourceReferenceCode(entry, source, row?.ref || null);
    }

    function dedupeEntryQaCitations(citations = []) {
      const seen = new Set();
      const output = [];
      for (const item of citations || []) {
        const key = entryQaCitationKey(item);
        if (key && seen.has(key)) continue;
        if (key) seen.add(key);
        output.push(item);
      }
      return output;
    }

    function entryQaCitationKey(item = {}) {
      const url = citationDisplayUrl(item);
      if (url) return "url:" + url.replace(/#.*$/, "").toLowerCase();
      const sourceId = String(item.sourceId || "").trim();
      if (sourceId) return "source:" + sourceId;
      const title = String(item.sourceTitle || item.title || "").replace(/\s+/g, " ").trim().toLowerCase();
      return title ? "title:" + title : "";
    }

    function renderCompanyAliasTags(entry, escapeHtml = (value) => String(value || "")) {
      const aliases = parseCompanyAliases(entry?.companyAliases || "");
      if (!aliases.length) return "";
      return `
        <div class="tag-row compact-tags">
          ${aliases.map((alias) => `<span class="tag">别名：${escapeHtml(alias)}</span>`).join("")}
        </div>
      `;
    }

    return {
      parseCompanyAliases,
      formatCompanyAliases,
      formatCompanyAliasesForEdit,
      normalizeCompanyLookupName,
      normalizeResearchReportBody,
      selectFinalResearchReportSegment,
      escapeRegExp,
      isReadOnlyResearchReport,
      isMarkdownReportEntry,
      isAutoLinkedStockCode,
      dedupeEntrySourceRows,
      sourceRowAnchor,
      shouldShowIgnoreSourceWarning,
      firstHttpUrl,
      isHttpUrl,
      citationDisplayUrl,
      sourceArchiveRelativeFile,
      entryDetailModelDeps,
      buildEntryReferenceText,
      matchingEntryQaSourceRow,
      entryQaCitationCode,
      dedupeEntryQaCitations,
      entryQaCitationKey,
      renderCompanyAliasTags
    };
  }

  function resolveCompanyNameNormalizer(globalRef) {
    if (globalRef?.CompanyNameNormalizer?.normalizeEntryCompanyLookupName) return globalRef.CompanyNameNormalizer;
    if (typeof module !== "undefined" && module.exports && typeof require === "function") {
      return require("../shared/company-name-normalizer.js");
    }
    return {
      normalizeEntryCompanyLookupName(value) {
        return String(value || "").trim().toLowerCase();
      }
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntrySharedModel = api;
})(typeof window !== "undefined" ? window : globalThis);
