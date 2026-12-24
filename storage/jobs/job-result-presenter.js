function createJobResultPresenter({
  jobResultStore = null,
  jobResultInlineMaxBytes = 20 * 1024
} = {}) {
  function retainProgressEvents(events) {
    const list = Array.isArray(events) ? events : [];
    const fieldEvents = list.filter((event) => event?.stage === "field-update").map(sanitizeProgressEvent);
    const recentEvents = list.slice(-80).map(sanitizeProgressEvent);
    const seen = new Set();
    return [...fieldEvents, ...recentEvents].filter((event) => {
      const key = [
        event?.updatedAt || "",
        event?.stage || "",
        event?.fieldKind || "",
        event?.field || "",
        event?.message || ""
      ].join("|");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(-140);
  }

  function sanitizeProgressEvent(event) {
    if (!event || typeof event !== "object") return null;
    const { monitor, ...eventValues } = event;
    const fieldKind = String(event.fieldKind || "");
    const isLargeFieldUpdate = event.stage === "field-update" || fieldKind === "companyIntro" || fieldKind === "section";
    const sanitizedMonitor = sanitizeProgressMonitor(monitor);
    return {
      ...eventValues,
      ...(sanitizedMonitor ? { monitor: sanitizedMonitor } : {}),
      detail: trimProgressText(event.detail, isLargeFieldUpdate ? 500 : 1000),
      before: trimProgressText(event.before, 300),
      after: trimProgressText(event.after, isLargeFieldUpdate ? 800 : 1200),
      truncated: Boolean(
        String(event.detail || "").length > (isLargeFieldUpdate ? 500 : 1000)
        || String(event.before || "").length > 300
        || String(event.after || "").length > (isLargeFieldUpdate ? 800 : 1200)
        || event.truncated
      )
    };
  }

  function sanitizeJobResult(result, context = {}) {
    if (!result || typeof result !== "object") return result || null;
    if (isHeavyRadarJob(context)) return summarizeHeavyJobResult(result, context);
    const next = { ...result };
    if (next.state && typeof next.state === "object") {
      next.state = summarizeResultState(next.state);
    }
    if (Array.isArray(next.ingestResults)) {
      next.ingestResults = next.ingestResults.map(summarizeIngestResult);
    }
    if (next.ingestResult && typeof next.ingestResult === "object") {
      next.ingestResult = summarizeIngestResult(next.ingestResult);
    }
    return next;
  }

  async function preparePersistedJobResult(result, context = {}) {
    const jobContext = normalizeJobContext(context);
    const sanitized = sanitizeJobResult(result, jobContext);
    if (!sanitized || typeof sanitized !== "object") return sanitized || null;
    const bytes = Buffer.byteLength(JSON.stringify(sanitized));
    if (!jobResultStore?.writeResult || bytes <= jobResultInlineMaxBytes) return sanitized;
    const storage = await jobResultStore.writeResult(jobContext.jobId, sanitized);
    return summarizeStoredJobResult(sanitized, storage);
  }

  async function hydratePersistedJobResult(result) {
    if (!result || typeof result !== "object") return result || null;
    if (!result.resultRef || !jobResultStore?.readResult) return sanitizeJobResult(result);
    try {
      return sanitizeJobResult(await jobResultStore.readResult(result.resultRef));
    } catch (error) {
      return {
        ...sanitizeJobResult(result),
        ok: false,
        error: `任务结果文件读取失败：${sanitizeJobError(error.message || String(error))}`
      };
    }
  }

  return {
    hydratePersistedJobResult,
    preparePersistedJobResult,
    retainProgressEvents,
    sanitizeJobError,
    sanitizeJobPayloadForStatus,
    sanitizeJobResult,
    sanitizeProgressEvent
  };
}

const MONITOR_STRING_FIELDS = new Set([
  "kind", "activity", "phase", "phaseLabel", "threadId", "failedStep", "draftId", "method", "generationStatus",
  "skippedPageRanges"
]);
const MONITOR_NUMBER_FIELDS = new Set([
  "elapsedSeconds", "step", "researchNotes", "discoveredSources", "supervisorMessages", "reportChars", "sourceCount",
  "totalQueries", "completedQueries", "successfulQueries", "failedQueries", "candidateSourceCount", "acceptedSourceCount",
  "rejectedSourceCount", "queryCount", "materialClaimCount", "evidenceGapCount", "claimCount", "verifiedClaimCount",
  "evidenceCount", "tierABSourceCount", "technicalArtifactCount", "independentBenchmarkCount", "unresolvedQuestionCount",
  "acceptedExternalInsightCount", "attributedExternalInsightCount", "conclusionEligibleExternalInsightCount",
  "claimCoverageRatio", "checkedCount", "findingCount", "blockingFindingCount", "warningFindingCount", "warningCount",
  "repairAttempt", "externalSourceCount", "anonymousMappingCount", "verifiedAnonymousMappingCount",
  "inputChars", "maxTokens", "timeoutSeconds", "retryMaxAttempts", "auditLaneCount", "targetFindingCount",
  "isolatedFindingCount", "systemicFindingCount", "unisolatableFindingCount", "removedChars", "removedRatio",
  "hypothesisFindingCount", "totalPageCount", "skippedTrailingPageCount", "targetPageCount", "pendingBatchCount"
]);
const MONITOR_BOOLEAN_FIELDS = new Set(["passed", "final", "degraded", "failed", "failClosed", "fallbackUsed"]);

function sanitizeProgressMonitor(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const result = {};
  for (const [key, fieldValue] of Object.entries(value)) {
    if (MONITOR_STRING_FIELDS.has(key)) {
      result[key] = trimProgressText(fieldValue, key === "threadId" ? 160 : 120);
      continue;
    }
    if (MONITOR_NUMBER_FIELDS.has(key)) {
      const number = Number(fieldValue);
      if (Number.isFinite(number)) result[key] = number;
      continue;
    }
    if (MONITOR_BOOLEAN_FIELDS.has(key)) result[key] = Boolean(fieldValue);
  }
  return Object.keys(result).length ? result : null;
}

function summarizeStoredJobResult(result, storage) {
  return {
    ok: Boolean(result.ok),
    error: sanitizeJobError(result.error || ""),
    entryId: result.entryId || "",
    entryTitle: result.entryTitle || result.companyName || "",
    companyName: result.companyName || result.entryTitle || "",
    draftId: result.draftId || "",
    addedDrafts: Number(result.addedDrafts || 0),
    updatedExisting: Boolean(result.updatedExisting),
    autoApproved: Boolean(result.autoApproved),
    resultRef: storage.resultRef,
    resultBytes: storage.resultBytes
  };
}

function summarizeHeavyJobResult(result, context = {}) {
  const state = result.state && typeof result.state === "object" ? result.state : null;
  const drafts = Array.isArray(state?.drafts) ? state.drafts : [];
  const entries = Array.isArray(state?.entries) ? state.entries : [];
  const sources = Array.isArray(state?.sources) ? state.sources : [];
  return {
    ok: Boolean(result.ok),
    error: sanitizeJobError(result.error || ""),
    entryId: result.entryId || "",
    entryTitle: result.entryTitle || result.companyName || "",
    companyName: result.companyName || result.entryTitle || context.payload?.companyName || "",
    draftId: result.draftId || "",
    addedDrafts: Number(result.addedDrafts || 0),
    updatedExisting: Boolean(result.updatedExisting),
    autoApproved: Boolean(result.autoApproved),
    stateSummary: state ? {
      entries: entries.length,
      drafts: drafts.length,
      sources: sources.length,
      financingRadarCandidates: Array.isArray(state.financingRadar?.candidates) ? state.financingRadar.candidates.length : undefined
    } : null
  };
}

function normalizeJobContext(context = {}) {
  if (typeof context === "string") return { jobId: context, type: "", payload: null };
  return {
    jobId: String(context.jobId || context.id || "job").trim() || "job",
    type: String(context.type || "").trim(),
    payload: context.payload && typeof context.payload === "object" ? context.payload : null
  };
}

function isHeavyRadarJob(context = {}) {
  const jobId = String(context.jobId || "").trim();
  const type = String(context.type || "").trim();
  const payload = context.payload || {};
  return jobId.startsWith("job_financing_radar_")
    || type === "financing-radar"
    || type === "us-company-radar-processing"
    || payload.resultPersistence === "summary"
    || payload.uploader === "融资雷达后台"
    || payload.channel === "融资雷达";
}

function summarizeResultState(state) {
  const entries = Array.isArray(state.entries) ? state.entries : [];
  const sources = Array.isArray(state.sources) ? state.sources : [];
  const drafts = Array.isArray(state.drafts) ? state.drafts : [];
  return {
    ...state,
    entries: entries.map((entry) => summarizeResultEntry(entry)),
    sources: sources.map((source) => summarizeResultSource(source)),
    drafts: drafts.slice(0, 20).map(summarizeResultDraft)
  };
}

function summarizeResultEntry(entry) {
  if (!entry || typeof entry !== "object") return entry;
  return {
    ...entry,
    companyIntro: trimProgressText(entry.companyIntro, 6000),
    aiInsights: trimProgressText(entry.aiInsights, 3000)
  };
}

function summarizeResultSource(source) {
  if (!source || typeof source !== "object") return source;
  return {
    ...source,
    parsedText: trimProgressText(source.parsedText, 1500),
    extractedMarkdown: trimProgressText(source.extractedMarkdown, 1500),
    publicPages: Array.isArray(source.publicPages)
      ? source.publicPages.map((page) => ({
        ...page,
        rawText: trimProgressText(page.rawText, 1200),
        rawMarkdown: trimProgressText(page.rawMarkdown, 1200),
        searchSummary: trimProgressText(page.searchSummary, 1000)
      }))
      : source.publicPages
  };
}

function summarizeResultDraft(draft) {
  if (!draft || typeof draft !== "object") return draft;
  return {
    ...draft,
    summary: trimProgressText(draft.summary, 2000),
    companyIntro: trimProgressText(draft.companyIntro, 6000),
    sections: summarizeSections(draft.sections, 6000),
    analysis: summarizeAnalysis(draft.analysis)
  };
}

function summarizeIngestResult(result) {
  if (!result || typeof result !== "object") return result;
  const next = { ...result };
  if (next.draft) next.draft = summarizeResultDraft(next.draft);
  if (next.source) next.source = summarizeResultSource(next.source);
  if (next.material) {
    next.material = {
      ...next.material,
      text: trimProgressText(next.material.text, 2000),
      rawText: trimProgressText(next.material.rawText, 2000),
      markdown: trimProgressText(next.material.markdown, 2000)
    };
  }
  return next;
}

function summarizeSections(sections, maxLength) {
  if (!sections || typeof sections !== "object") return sections;
  return Object.fromEntries(
    Object.entries(sections).map(([key, value]) => [key, trimProgressText(value, maxLength)])
  );
}

function summarizeAnalysis(analysis) {
  if (!analysis || typeof analysis !== "object") return analysis;
  const next = { ...analysis };
  if (next.companyIntroData) next.companyIntroData = trimProgressText(JSON.stringify(next.companyIntroData), 4000);
  return next;
}

function trimProgressText(value, maxLength) {
  const text = String(value || "");
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength)}...`;
}

function sanitizeJobError(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (/<!doctype\s+html|<html[\s>]/i.test(text)) {
    const title = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "";
    const heading = text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "";
    const plain = stripHtml(title || heading || text);
    if (/502|bad gateway/i.test(plain || text)) return "远端服务返回 502 Bad Gateway，请检查搜索目标或反向代理状态";
    return plain ? `远端返回 HTML 错误页：${plain.slice(0, 200)}` : "远端返回 HTML 错误页";
  }
  return stripHtml(text).replace(/\s+/g, " ").slice(0, 500);
}

function sanitizeJobPayloadForStatus(payload) {
  if (!payload || typeof payload !== "object") return null;
  const next = {};
  ["entryType", "entryName", "companyName", "uploader", "channel", "source"].forEach((key) => {
    if (payload[key] !== undefined && payload[key] !== null) next[key] = String(payload[key]).slice(0, 120);
  });
  if (payload.researchTemplate) next.researchTemplate = String(payload.researchTemplate).slice(0, 80);
  return Object.keys(next).length ? next : null;
}

function stripHtml(value) {
  return String(value || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

module.exports = { createJobResultPresenter };
