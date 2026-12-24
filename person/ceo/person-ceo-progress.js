const {
  compactText,
  pageText,
  sourceNameFromUrl,
  sourceTypeFromPage
} = require("./person-ceo-public-pages.js");

function reportPersonProgress(context = {}, progress = {}) {
  if (typeof context.reportProgress === "function") return context.reportProgress(progress);
  if (typeof context.updateProgress === "function") return context.updateProgress(progress);
  return null;
}

function buildPersonTraceProgress(progress = {}) {
  return {
    stage: progress.stage || "",
    stageIndex: progress.stageIndex,
    status: progress.status || "",
    message: progress.message || "",
    detail: progress.detail || "",
    personId: progress.personId || "",
    personName: progress.personName || "",
    companyId: progress.companyId || "",
    companyName: progress.companyName || "",
    mode: progress.mode || "",
    queryCount: Number(progress.queryCount || 0),
    pageCount: Number(progress.pageCount || 0),
    usablePageCount: Number(progress.usablePageCount || 0),
    evidenceCount: Number(progress.evidenceCount || 0),
    factCount: Number(progress.factCount || 0),
    skippedCount: Number(progress.skippedCount || 0),
    conflictedCount: Number(progress.conflictedCount || 0),
    sourcePages: Array.isArray(progress.sourcePages) ? progress.sourcePages : [],
    evidence: Array.isArray(progress.evidence) ? progress.evidence : [],
    skipped: Array.isArray(progress.skipped) ? progress.skipped : []
  };
}

function summarizePagesForProgress(pages = []) {
  return (pages || []).slice(0, 12).map((page) => ({
    title: compactText(page?.title || page?.url || "公开资料", 120),
    url: String(page?.url || "").trim(),
    sourceName: page?.sourceName || sourceNameFromUrl(page?.url || ""),
    sourceType: sourceTypeFromPage(page || {}),
    queryIntent: page?.queryIntent || "",
    query: page?.query || "",
    status: page?.status || page?.statusCode || page?.httpStatus || "",
    excerpt: compactText(pageText(page || {}), 220)
  }));
}

function summarizeEvidenceForProgress(evidence = []) {
  return (evidence || []).slice(0, 12).map((item) => ({
    id: item?.id || "",
    title: compactText(item?.title || item?.sourceName || "来源", 120),
    url: String(item?.url || "").trim(),
    sourceName: item?.sourceName || sourceNameFromUrl(item?.url || ""),
    sourceType: item?.sourceType || "",
    queryIntent: item?.meta?.queryIntent || "",
    matchedBy: item?.meta?.matchedBy || "",
    usagePolicy: item?.usagePolicy || "",
    excerpt: compactText(item?.excerpt || "", 220)
  }));
}

function summarizeSkippedForProgress(skipped = []) {
  return (skipped || []).slice(0, 20).map((item) => ({
    title: compactText(item?.title || item?.url || "跳过来源", 120),
    url: String(item?.url || "").trim(),
    reason: compactText(item?.reason || item?.message || String(item || ""), 160)
  }));
}

module.exports = {
  buildPersonTraceProgress,
  reportPersonProgress,
  summarizeEvidenceForProgress,
  summarizePagesForProgress,
  summarizeSkippedForProgress
};
