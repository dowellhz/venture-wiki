"use strict";

const {
  appendLinesToHeadingSection,
  cleanSourceUrl,
  dedupeReferences,
  extractPendingReferencesFromText,
  extractUrlsFromText,
  hasPendingReferenceHeading,
  hasReferenceHeading,
  normalizeReferenceText,
  normalizeReportForStorage,
  normalizeSourceKey,
  referenceSectionHasUrl,
  renameHeading
} = require("./markdown-report-normalization-service.js");

function appendReportReferenceSectionFromSources(report, sources = [], options = {}) {
  let text = normalizeReportForStorage(report, { selectFinalBody: false }).trim();
  if (!text || hasReferenceHeading(text) && hasPendingReferenceHeading(text) && referenceSectionHasUrl(text)) return text;
  const includePendingReferences = options.includePendingReferences !== false;
  const pages = normalizeReportSources(sources);
  const formalSources = dedupeReferences([
    ...pages.filter((page) => cleanSourceUrl(page.url || "")),
    ...extractUrlsFromText(text).map((url) => ({ title: url, url, searchSummary: "" }))
  ]).slice(0, 20);
  const pendingSources = includePendingReferences ? dedupeReferences([
    ...pages.filter((page) => !cleanSourceUrl(page.url || "") && normalizeReferenceText(page.title || page.searchSummary || page.rawText)),
    ...extractPendingReferencesFromText(text)
  ]).slice(0, 20) : [];
  if (includePendingReferences && !formalSources.length && !pendingSources.length) {
    pendingSources.push({
      title: "Open Deep Research 未返回可核验 URL",
      searchSummary: "需人工补充正式参考来源；当前报告不应把无 URL 资料写入正式参考来源。"
    });
  }
  if (hasReferenceHeading(text) && !referenceSectionHasUrl(text)) {
    if (formalSources.length) {
      text = appendLinesToHeadingSection(text, /^(?:参考来源|引用来源|资料来源)$/, formatFormalReferenceLines(formalSources));
    } else {
      text = renameHeading(text, /^(?:参考来源|引用来源|资料来源)$/, "待核验参考");
    }
  }
  const blocks = [];
  if (!hasReferenceHeading(text) && formalSources.length) {
    blocks.push("# 参考来源", "", formatFormalReferenceLines(formalSources).join("\n"));
  }
  if (!hasPendingReferenceHeading(text) && pendingSources.length) {
    blocks.push("# 待核验参考", "", formatPendingReferenceLines(pendingSources).join("\n"));
  }
  if (!blocks.length) return text;
  return `${text}\n\n${blocks.join("\n")}`;
}

function normalizeReportSources(sources = []) {
  const pages = [];
  const seen = new Set();
  const addPage = (source = {}) => {
    const url = cleanSourceUrl(source.url || source.href || source.link || "");
    const title = String(source.title || source.name || url || "Open Deep Research 来源").trim();
    const key = normalizeSourceKey(url || title);
    if (!key || seen.has(key)) return;
    seen.add(key);
    pages.push({
      title,
      url,
      rawText: String(source.rawText || source.text || source.snippet || source.summary || title || url || "").trim(),
      rawMarkdown: String(source.rawMarkdown || source.markdown || "").trim(),
      searchSummary: String(source.searchSummary || source.summary || source.snippet || "").trim()
    });
  };
  for (const source of Array.isArray(sources) ? sources : []) {
    if (source && typeof source === "object") addPage(source);
    else if (source) addPage({ url: String(source), title: String(source) });
  }
  return pages;
}

function formatFormalReferenceLines(sources = []) {
  return sources.map((page, index) => {
    const title = normalizeReferenceText(page.title || page.url || `来源 ${index + 1}`);
    const summary = normalizeReferenceText(page.searchSummary || page.rawText || "");
    const url = cleanSourceUrl(page.url || "");
    const parts = [`${index + 1}. ${title}`];
    if (url) parts.push(url);
    if (summary && summary !== title && summary !== url) parts.push(summary.slice(0, 180));
    return parts.join(" - ");
  });
}

function formatPendingReferenceLines(sources = []) {
  return sources.map((page, index) => {
    const title = normalizeReferenceText(page.title || page.name || page.searchSummary || page.rawText || `待核验资料 ${index + 1}`);
    const summary = normalizeReferenceText(page.searchSummary || page.rawText || "");
    const parts = [`${index + 1}. ${title}`];
    if (summary && summary !== title) parts.push(summary.slice(0, 180));
    return parts.join(" - ");
  });
}

module.exports = {
  appendReportReferenceSectionFromSources,
  normalizeReportSources
};
