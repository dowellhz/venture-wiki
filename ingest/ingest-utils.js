const { buildSourceFingerprint } = require("../ingest-pipeline/source-draft-builder.js");
const {
  COMPANY_DETAIL_CORE_SECTIONS
} = require("../shared/company-detail-section-order.js");
const { shortenExtractionError } = require("../shared/file-extraction-error.js");

function isStaleStateWriteError(error) {
  return /State changed during long-running task|refusing stale content overwrite/i.test(String(error?.message || error || ""));
}

function cloneRecord(record) {
  return record ? JSON.parse(JSON.stringify(record)) : null;
}

function upsertById(collection, record, { prepend = false } = {}) {
  if (!record?.id || !Array.isArray(collection)) return;
  const index = collection.findIndex((item) => item?.id === record.id);
  if (index >= 0) {
    collection[index] = record;
  } else if (prepend) {
    collection.unshift(record);
  } else {
    collection.push(record);
  }
}

function emitDraftFieldUpdateEvents(state, draft, context = {}) {
  if (!context.reportProgress || !draft) return;
  const existing = findExistingEntryForDraft(state, draft);
  const base = {
    stage: "field-update",
    stageIndex: 3,
    entryId: existing?.id || "",
    entryTitle: draft.title || existing?.title || "",
    status: "ready"
  };
  const fields = [
    { fieldKind: "summary", field: "摘要", before: existing?.summary || "", after: draft.summary || "" },
    { fieldKind: "companyIntro", field: draft.type === "公司" ? "公司介绍" : "正文", before: existing?.companyIntro || "", after: draft.companyIntro || "" },
    ...Object.entries(draft.sections || {}).map(([field, after]) => ({
      fieldKind: "section",
      field,
      before: existing?.sections?.[field] || "",
      after: String(after || "")
    }))
  ];
  for (const item of fields) {
    if (!String(item.after || "").trim()) continue;
    context.reportProgress({
      ...base,
      ...item,
      message: `AI 已生成「${item.field}」，正在更新详情页。`,
      detail: String(item.after || "").slice(0, 180)
    });
  }
}

function emitDraftFieldPendingEvents(state, draft, context = {}, sectionTitles = []) {
  if (!context.reportProgress || !draft) return;
  const existing = findExistingEntryForDraft(state, draft);
  const base = {
    stage: "field-update",
    stageIndex: 2,
    entryId: existing?.id || "",
    entryTitle: draft.title || existing?.title || "",
    status: "pending"
  };
  const fields = [
    { fieldKind: "summary", field: "摘要", before: existing?.summary || "" },
    { fieldKind: "companyIntro", field: "公司介绍", before: existing?.companyIntro || "" },
    ...defaultCompanySectionTitles(sectionTitles).map((field) => ({
      fieldKind: "section",
      field,
      before: existing?.sections?.[field] || ""
    }))
  ];
  for (const item of fields) {
    context.reportProgress({
      ...base,
      ...item,
      after: "",
      message: `准备生成「${item.field}」。`,
      detail: item.before ? String(item.before).slice(0, 180) : "暂无原内容"
    });
  }
}

function defaultCompanySectionTitles(sectionTitles = []) {
  const titles = Array.isArray(sectionTitles) ? sectionTitles.filter(Boolean) : [];
  if (titles.length) return titles;
  return [...COMPANY_DETAIL_CORE_SECTIONS];
}

function findExistingEntryForDraft(state, draft) {
  const normalizedTitle = normalizeLookupName(draft.title);
  return (state.entries || []).find((entry) => {
    if (entry.type !== draft.type || entry.status !== "已发布") return false;
    return normalizeLookupName(entry.title) === normalizedTitle;
  }) || null;
}

function normalizeLookupName(value) {
  return String(value || "").trim().replace(/[（(].*?[）)]/g, "").toLowerCase();
}

function findDuplicateSource(state, material, targetType = "公司") {
  const fingerprint = buildSourceFingerprint(material);
  if (!fingerprint) return null;
  const duplicate = (state.sources || []).find((source) => source.sourceFingerprint === fingerprint);
  if (!duplicate) return null;
  return sourceHasActiveUsageForType(state, duplicate, targetType) ? duplicate : null;
}

function sourceHasActiveUsageForType(state, source, targetType = "公司") {
  if ((source?.ingestActiveUsageTypes || []).includes(targetType)) return true;
  const sourceId = source?.id;
  if (!sourceId) return false;
  const usedByEntries = (source.usedBy || [])
    .map((entryId) => (state.entries || []).find((entry) => entry.id === entryId))
    .filter(Boolean);
  if (usedByEntries.some((entry) => entry.type === targetType)) return true;
  return (state.drafts || []).some((draft) => {
    if (draft.type !== targetType) return false;
    return (draft.sourceIds || []).includes(sourceId);
  });
}

function normalizeEntryTypeOption(value) {
  const normalized = String(value || "公司").trim();
  return ["公司", "行业", "人物", "政策法规"].includes(normalized) ? normalized : "公司";
}

function dedupePublicPages(pages = []) {
  const seen = new Set();
  return (pages || []).filter((page) => {
    const key = normalizePageIdentity(page);
    if (!key) return false;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizePageIdentity(page = {}) {
  const raw = String(page.url || page.href || "").trim();
  if (raw) {
    try {
      const url = new URL(raw);
      ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"].forEach((key) => url.searchParams.delete(key));
      url.hash = "";
      return url.toString().replace(/\/+$/, "").toLowerCase();
    } catch {
      return raw.replace(/\/+$/, "").toLowerCase();
    }
  }
  return String(page.title || page.searchSummary || page.rawText || "").slice(0, 180).trim().toLowerCase();
}

function appendMaterialPaths(path, urls = []) {
  const values = String(path || "").split(/\s*;\s*/).filter(Boolean);
  const seen = new Set(values.map((item) => item.trim()));
  for (const url of urls || []) {
    const value = String(url || "").trim();
    if (!value || seen.has(value)) continue;
    values.push(value);
    seen.add(value);
  }
  return values.join(" ; ");
}

function mergeMaterialResearchPlan(plan = {}, queries = []) {
  const current = plan && typeof plan === "object" ? plan : {};
  const existing = Array.isArray(current.queries) ? current.queries : [];
  const queryItems = [
    ...existing,
    ...(queries || []).map((item) => ({
      section: item.section || "融资历史",
      key: item.key || "融资历史补搜",
      query: item.query
    }))
  ].filter((item) => String(item.query || "").trim());
  const seen = new Set();
  return {
    ...current,
    queries: queryItems.filter((item) => {
      const key = String(item.query || "").trim();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
  };
}

function timingMeta(companyName = "", material = {}, extra = {}) {
  return {
    companyName: companyName || material.companyName || "",
    sourceTitle: material.title || "",
    sourcePath: material.path || material.originalPath || "",
    textLength: String(material.text || "").length,
    publicPageCount: Array.isArray(material.publicPages) ? material.publicPages.length : 0,
    ...extra
  };
}

module.exports = {
  isStaleStateWriteError,
  cloneRecord,
  upsertById,
  emitDraftFieldUpdateEvents,
  emitDraftFieldPendingEvents,
  defaultCompanySectionTitles,
  findExistingEntryForDraft,
  normalizeLookupName,
  findDuplicateSource,
  sourceHasActiveUsageForType,
  normalizeEntryTypeOption,
  dedupePublicPages,
  normalizePageIdentity,
  appendMaterialPaths,
  mergeMaterialResearchPlan,
  shortenExtractionError,
  timingMeta
};
