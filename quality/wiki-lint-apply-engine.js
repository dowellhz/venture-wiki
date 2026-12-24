const { compileCandidateEffects } = require("./wiki-lint-finding-model.js");
const {
  candidateKindsForHandler,
  getCandidateSpec,
  resolveCandidateExecutionConflicts
} = require("../shared/wiki-lint-candidate-registry.js");
const {
  dirtySourceScore,
  isSourceDumpCompanyIntro,
  isUsableRebuildText
} = require("./wiki-lint-source-quality-service.js");
const { normalizeSectionMapLeadingCommas } = require("../text/public.js");
const {
  defaultAutoApplyKinds,
  resolveAutoApplyKinds
} = require("../shared/wiki-lint-auto-apply-kinds.js");
const {
  autoRepairEntryRegression,
  evaluateEntryRegression
} = require("../shared/entry-regression-signal-service.js");

const SECTION_PUNCTUATION_KIND = "normalize_section_punctuation";
const LOCAL_CANDIDATE_KINDS = candidateKindsForHandler("local");

function autoApplyDeterministicFindings(state, options) {
  const allowedKinds = new Set(resolveAutoApplyKinds(state.lintConfig?.autoApplyKinds));
  const applied = [];
  const planned = (state.lintFindings || [])
    .filter((finding) => finding.status === "open")
    .map((finding) => ({
      finding,
      candidate: (finding.candidates || []).find((candidate) => (
        allowedKinds.has(candidate.kind) && isDeterministicCandidate(candidate)
      ))
    }))
    .filter((item) => item.candidate);
  const executionPlan = resolveCandidateExecutionConflicts(planned);
  for (const deferred of executionPlan.rejected) {
    deferred.finding.detail = {
      ...(deferred.finding.detail || {}),
      autoApplyDeferred: {
        reason: deferred.reason,
        conflictGroup: deferred.conflictGroup || "",
        conflictWith: deferred.conflictWith || ""
      }
    };
  }
  for (const { finding, candidate } of executionPlan.selected) {
    const execution = buildExecution({ finding, candidate, id: options.id("lint_exec"), startedAt: options.now(), actor: "wiki.lint", mode: "auto" });
    execution.effects = compileCandidateEffects(finding, candidate);
    try {
      const result = applyCandidate(state, finding, candidate, options);
      execution.status = result.changed ? "succeeded" : "skipped";
      execution.bytesWritten = result.bytesWritten || 0;
      finding.status = result.changed ? "resolved" : finding.status;
      finding.resolvedAt = result.changed ? options.now() : finding.resolvedAt || "";
      finding.updatedAt = options.now();
      execution.finishedAt = options.now();
    } catch (error) {
      execution.error = error.message || String(error);
      execution.errorType = classifyApplyError(error, { finding, candidate });
      execution.finishedAt = options.now();
      finding.detail = { ...(finding.detail || {}), lastError: execution.error, lastErrorType: execution.errorType, lastFailedAt: execution.finishedAt };
    }
    applied.push(execution);
  }
  if (applied.length) state.lintExecutions = [...applied, ...(state.lintExecutions || [])].slice(0, 500);
  return applied;
}

function applyCandidate(state, finding, candidate, options) {
  const spec = getCandidateSpec(candidate?.kind);
  if (!spec || spec.handler !== "local") throw new Error(`Unsupported candidate kind: ${candidate?.kind || ""}`);
  if (spec.targetTypes.length && !spec.targetTypes.includes(finding?.targetType)) {
    throw new Error(`Unsupported target type for ${candidate.kind}: ${finding?.targetType || ""}`);
  }
  const { cleanPublicPageText, citationEvidenceService, minParsedTextLength } = options;
  if (candidate.kind === SECTION_PUNCTUATION_KIND) {
    const entry = (state.entries || []).find((item) => item.id === finding.targetId);
    if (!entry) throw new Error("Entry not found");
    const before = JSON.stringify(entry.sections || {});
    entry.sections = normalizeSectionMapLeadingCommas(entry.sections);
    const after = JSON.stringify(entry.sections || {});
    if (before !== after) entry.updatedAt = options.now ? options.now() : new Date().toISOString();
    return { changed: before !== after, bytesWritten: Buffer.byteLength(after) };
  }
  if (candidate.kind === "rebuild_company_intro") {
    return rebuildCompanyIntroFromSources(state, finding, options);
  }
  if (candidate.kind === "expire_pending_source") {
    const source = (state.sources || []).find((item) => item.id === finding.targetId);
    if (!source) throw new Error("Source not found");
    const before = JSON.stringify({ ignoredForIngest: source.ignoredForIngest, verified: source.verified });
    source.ignoredForIngest = true;
    source.ignoredAt = options.now ? options.now() : new Date().toISOString();
    source.verified = "过期未引用，已从入库候选淘汰";
    const after = JSON.stringify({ ignoredForIngest: source.ignoredForIngest, verified: source.verified });
    return { changed: before !== after, bytesWritten: Buffer.byteLength(after) };
  }
  if (candidate.kind === "rebuild_citations") {
    if (!citationEvidenceService?.buildEntryCitations || !citationEvidenceService?.verifyEntryCitations) {
      throw new Error("Citation evidence service is not configured");
    }
    const entry = (state.entries || []).find((item) => item.id === finding.targetId);
    if (!entry) throw new Error("Entry not found");
    const sources = (entry.sourceIds || []).map((sourceId) => (state.sources || []).find((source) => source.id === sourceId)).filter(Boolean);
    const baseline = clonePlainObject(entry);
    const before = JSON.stringify(entry.citations || {});
    entry.citations = citationEvidenceService.buildEntryCitations(entry, sources);
    const failed = citationEvidenceService.verifyEntryCitations(entry, sources).filter((item) => !item.ok);
    if (failed.length) {
      replaceEntryState(entry, baseline);
      throw new Error(`Citation verification failed after rebuild: ${failed.map((item) => item.id).join(",")}`);
    }
    guardEntryRegression({ baseline, entry });
    const after = JSON.stringify(entry.citations || {});
    return { changed: before !== after, bytesWritten: Buffer.byteLength(after) };
  }
  if (candidate.kind !== "clean_source_text") throw new Error(`Unsupported candidate kind: ${candidate.kind}`);
  const source = (state.sources || []).find((item) => item.id === finding.targetId);
  if (!source) throw new Error("Source not found");
  const before = JSON.stringify({
    summary: source.summary || "",
    parsedText: source.parsedText || "",
    publicPages: (source.publicPages || []).map((page) => ({ rawText: page.rawText || "", rawMarkdown: page.rawMarkdown || "" }))
  });
  source.summary = cleanPublicPageText(source.summary || "").slice(0, 300);
  if (source.parsedText) source.parsedText = cleanPublicPageText(source.parsedText);
  for (const page of source.publicPages || []) {
    if (page.rawText) page.rawText = cleanPublicPageText(page.rawText);
    if (page.rawMarkdown) page.rawMarkdown = cleanPublicPageText(page.rawMarkdown);
    if (String(page.rawText || "").trim().length < minParsedTextLength && page.searchSummary) {
      page.rawText = "";
    }
  }
  source.verified = ["人工确认通过", "人工审核通过"].includes(source.verified) ? source.verified : "已自动清洗，待更新确认";
  const after = JSON.stringify({
    summary: source.summary || "",
    parsedText: source.parsedText || "",
    publicPages: (source.publicPages || []).map((page) => ({ rawText: page.rawText || "", rawMarkdown: page.rawMarkdown || "" }))
  });
  return { changed: before !== after, bytesWritten: Buffer.byteLength(after) };
}

function pickApplyCandidate(finding, candidateId = "") {
  const candidates = Array.isArray(finding.candidates) ? finding.candidates : [];
  if (candidateId) return candidates.find((candidate) => candidate.id === candidateId);
  return LOCAL_CANDIDATE_KINDS
    .map((kind) => candidates.find((candidate) => candidate.kind === kind))
    .find(Boolean) || candidates[0] || null;
}

function canApplyTargetLocally(finding, candidate) {
  const spec = getCandidateSpec(candidate?.kind);
  return Boolean(spec && spec.handler === "local" && spec.targetTypes.includes(finding?.targetType));
}

function rebuildCompanyIntroFromSources(state, finding, options = {}) {
  const { normalizer, syncCompanyIntroSection, citationEvidenceService } = options;
  if (!normalizer?.ensureDetailedCompanyIntro) throw new Error("Company intro normalizer is not configured");
  const entry = (state.entries || []).find((item) => item.id === finding.targetId);
  if (!entry) throw new Error("Entry not found");
  if (entry.type !== "公司") throw new Error("Only company entries can rebuild company intro");
  const sources = (entry.sourceIds || []).map((sourceId) => (state.sources || []).find((source) => source.id === sourceId)).filter(Boolean);
  const baseline = clonePlainObject(entry);
  const sourceText = buildCompanyIntroRebuildText(entry, sources, options);
  if (!sourceText.trim()) throw new Error("No source text available");
  const before = JSON.stringify({
    companyIntro: entry.companyIntro || "",
    sections: entry.sections || {},
    citations: entry.citations || {}
  });
  const rebuiltIntro = normalizer.ensureDetailedCompanyIntro("", sourceText, entry.title, entry.type, entry.summary);
  if (!rebuiltIntro || isSourceDumpCompanyIntro(rebuiltIntro)) throw new Error("Rebuilt company intro is still not usable");
  const normalizedSections = normalizer.normalizeSections
    ? normalizer.normalizeSections(entry.type, entry.sections || {})
    : entry.sections || {};
  if (typeof options.buildCanonicalCompanyIntro !== "function") {
    throw new Error("Company intro builder is not configured");
  }
  const canonicalIntro = options.buildCanonicalCompanyIntro({
    title: entry.title,
    summary: entry.summary,
    companyIntro: rebuiltIntro,
    companyIntroData: entry.companyIntroData || {},
    sections: normalizedSections,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeWikiText: normalizer.normalizeWikiText,
    preferSections: false
  });
  entry.companyIntro = canonicalIntro.companyIntro || rebuiltIntro;
  entry.companyIntroData = canonicalIntro.companyIntroData || entry.companyIntroData || {};
  entry.sections = syncCompanyIntroSection(entry.type, normalizedSections, entry.companyIntro);
  if (citationEvidenceService?.buildEntryCitations) {
    entry.citations = citationEvidenceService.buildEntryCitations(entry, sources);
  }
  entry.updatedAt = options.now ? options.now() : new Date().toISOString();
  guardEntryRegression({ baseline, entry });
  const after = JSON.stringify({
    companyIntro: entry.companyIntro || "",
    sections: entry.sections || {},
    citations: entry.citations || {}
  });
  return { changed: before !== after, bytesWritten: Buffer.byteLength(after) };
}

function guardEntryRegression({ baseline, entry }) {
  const initial = evaluateEntryRegression({ previous: baseline, next: entry });
  const repaired = autoRepairEntryRegression({ previous: baseline, next: entry, report: initial });
  if (!repaired.report.blocking) return repaired;
  replaceEntryState(entry, baseline);
  const kinds = repaired.report.signals.map((signal) => signal.kind).join(",");
  throw new Error(`Wiki Lint quality gate blocked content regression: ${kinds}`);
}

function replaceEntryState(target, source) {
  for (const key of Object.keys(target || {})) {
    if (!Object.prototype.hasOwnProperty.call(source || {}, key)) delete target[key];
  }
  Object.assign(target, source || {});
}

function clonePlainObject(value) {
  return JSON.parse(JSON.stringify(value || {}));
}

function buildEntrySourceText(sources) {
  return (sources || []).map((source) => [
    source.title ? `# ${source.title}` : "",
    source.summary || "",
    source.parsedText || "",
    ...(source.publicPages || []).map((page, index) => [
      `来源${index + 1}：${page.title || page.url || "公开网页"}`,
      page.rawText || page.rawMarkdown || page.searchSummary || page.searchSnippet || ""
    ].filter(Boolean).join("\n"))
  ].filter(Boolean).join("\n\n")).filter(Boolean).join("\n\n");
}

function buildCompanyIntroRebuildText(entry, sources, options = {}) {
  const cleanPublicPageText = options.cleanPublicPageText || ((text) => String(text || ""));
  const entryFacts = [
    entry.summary || "",
    ...Object.entries(entry.sections || {})
      .filter(([name]) => !["公司简介", "公司介绍", "CEO"].includes(name))
      .map(([name, value]) => `${name}：${value}`)
  ].filter((text) => isUsableRebuildText(text)).join("\n\n");
  const sourceFacts = (sources || []).map((source) => {
    const cleanPages = (source.publicPages || [])
      .filter((page) => page?.rawText || page?.rawMarkdown || page?.searchSummary)
      .filter((page) => dirtySourceScore({ parsedText: page.rawText || page.rawMarkdown || page.searchSummary || "" }).score < 2)
      .map((page, index) => [
        `来源${index + 1}：${page.title || page.url || "公开网页"}`,
        cleanPublicPageText(page.rawText || page.rawMarkdown || page.searchSummary || "")
      ].filter(Boolean).join("\n"));
    return [
      source.summary || "",
      dirtySourceScore({ parsedText: source.parsedText || "" }).score < 2 ? source.parsedText || "" : "",
      ...cleanPages
    ].filter((text) => isUsableRebuildText(text)).join("\n\n");
  }).filter(Boolean).join("\n\n");
  return [entryFacts, sourceFacts].filter(Boolean).join("\n\n");
}

function buildExecution({ finding, candidate, id, startedAt, actor, mode }) {
  return {
    id,
    findingId: finding.id,
    fingerprint: finding.fingerprint || "",
    category: finding.category || "",
    severity: finding.severity || "",
    targetType: finding.targetType || "",
    targetId: finding.targetId || "",
    title: finding.title || "",
    candidateId: candidate.id,
    candidateKind: candidate.kind || "",
    candidateLabel: candidate.label || "",
    candidatePayload: candidate.payload && typeof candidate.payload === "object"
      ? { ...candidate.payload }
      : {},
    actor: actor || "wiki.lint",
    mode: mode || "manual",
    status: "failed",
    startedAt,
    finishedAt: "",
    error: "",
    errorType: "",
    bytesWritten: 0
  };
}

function classifyApplyError(error, { candidate } = {}) {
  const message = String(error?.message || error || "");
  if (/Source not found|No source text available|来源|source/i.test(message) && /not found|missing|未找到|不可用|No source/i.test(message)) return "source-missing";
  if (/Citation evidence service|citation|quote|引用|逐字/i.test(message)) return "citation-shape";
  if (/Unsupported candidate kind|Unsupported/i.test(message) || candidate?.kind === "web_research") return "unsupported-candidate";
  if (/quality|门禁|blocked|质量/i.test(message)) return "quality-blocked";
  if (/stale|snippet|version|冲突|过期/i.test(message)) return "stale-content";
  return "unknown";
}

function isDeterministicCandidate(candidate) {
  return defaultAutoApplyKinds().includes(candidate?.kind);
}

module.exports = {
  autoApplyDeterministicFindings,
  applyCandidate,
  pickApplyCandidate,
  canApplyTargetLocally,
  rebuildCompanyIntroFromSources,
  buildEntrySourceText,
  buildCompanyIntroRebuildText,
  buildExecution,
  classifyApplyError,
  isDeterministicCandidate,
  guardEntryRegression,
  defaultAutoApplyKinds,
  resolveAutoApplyKinds
};
