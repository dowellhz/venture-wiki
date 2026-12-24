const crypto = require("node:crypto");
const { buildFormattedSections } = require("../company/formatting/company-financial-section-structure.js");
const { claimsFromCompanyFieldEvidence } = require("../shared/fact-claim-model.js");
const { summarizeClaims } = require("../shared/claim-summary-service.js");
const { normalizeValidatedClearSections } = require("../quality/field-update-guard.js");

function buildSourceRecord({
  sourceId,
  material,
  options,
  analysis,
  summary,
  cleanedText,
  createdAt
}) {
  return {
    id: sourceId,
    type: material.sourceType || options.sourceType,
    title: material.title,
    uploader: options.uploader,
    channel: material.channel || options.channel,
    createdAt,
    fileVersion: material.version || "v1",
    path: material.path,
    originalPath: material.originalPath || "",
    publicPages: material.publicPages || [],
    sourceIdentityDecisions: material.sourceIdentityDecisions || [],
    rejectedSourceAttempts: material.rejectedSourceAttempts || [],
    withheldSourceAttempts: material.withheldSourceAttempts || [],
    uploadedText: material.uploadedText || "",
    researchPlan: material.researchPlan || { gaps: [], queries: [] },
    renderMode: material.renderMode || material.researchPlan?.renderMode || "",
    researchTemplate: material.researchTemplate || material.researchPlan?.template || "",
    extractedEntities: material.extractedEntities || [],
    rag: material.rag || { enabled: false },
    sourcePriority: material.sourcePriority || "",
    sourceFingerprint: buildSourceFingerprint(material),
    requireSourceVerification: Boolean(material.requireSourceVerification),
    summary,
    parsedText: cleanedText,
    ...(analysis.modelCheckpointWarnings?.length ? { modelCheckpointWarnings: structuredClone(analysis.modelCheckpointWarnings) } : {}),
    translationProvenance: analysis.translationProvenance || null,
    usedBy: [],
    verified: analysis.engine === "deepseek" ? "DeepSeek 已处理，待人工审核" : "本地规则已处理，待人工审核"
  };
}

function buildSupportingSourceRecord({
  sourceId,
  source,
  options,
  createdAt
}) {
  const cleanedText = String(source.text || "").trim();
  return {
    id: sourceId,
    type: source.sourceType || options.sourceType,
    title: source.title || source.path || "补充来源",
    uploader: options.uploader,
    channel: source.channel || options.channel,
    createdAt,
    fileVersion: "supporting-source-v1",
    path: source.path || source.originalPath || "",
    originalPath: source.originalPath || source.path || "",
    publicPages: source.publicPages || [],
    researchPlan: { gaps: [], queries: [] },
    renderMode: "",
    researchTemplate: "",
    extractedEntities: [],
    rag: { enabled: false },
    sourcePriority: source.sourcePriority || "",
    sourceFingerprint: buildSourceFingerprint({
      title: source.title,
      text: cleanedText,
      path: source.path || source.originalPath,
      originalPath: source.originalPath,
      publicPages: source.publicPages
    }),
    requireSourceVerification: Boolean(source.requireSourceVerification),
    summary: cleanedText.slice(0, 500),
    parsedText: cleanedText,
    usedBy: [],
    verified: "补充来源已归档，待人工审核"
  };
}

function buildSourceFingerprint(material = {}) {
  const urls = Array.isArray(material.publicPages)
    ? material.publicPages.map((page) => normalizeFingerprintUrl(page?.url)).filter(Boolean)
    : [];
  const identity = [
    normalizeFingerprintUrl(material.url),
    normalizeFingerprintUrl(material.path),
    normalizeFingerprintUrl(material.originalPath),
    ...urls
  ].filter(Boolean);
  if (identity.length) return stableHash(identity.sort().join("|"));
  const fallback = [material.title || "", material.version || "", String(material.text || "").slice(0, 2000)].join("|");
  return stableHash(fallback);
}

function normalizeFingerprintUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^(pasted|ai-public-profile|lint-finding):/i.test(raw)) return raw.toLowerCase();
  try {
    const url = new URL(raw);
    ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid"].forEach((key) => url.searchParams.delete(key));
    url.hash = "";
    return url.toString().replace(/\/+$/, "").toLowerCase();
  } catch {
    return raw.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  }
}

function stableHash(value) {
  return crypto.createHash("sha1").update(String(value || "")).digest("hex");
}

function buildDraftRecord({
  draftId,
  title,
  type,
  summary,
  companyIntro,
  companyIntroData,
  sections,
  material,
  options,
  specifiedCompany,
  sourceId,
  analysis,
  fieldEvidence = [],
  createdAt
}) {
  const draft = {
    id: draftId,
    title,
    type,
    summary,
    companyIntro,
    companyIntroData: companyIntroData || analysis.companyIntroData || {},
    sections,
    formattedSections: buildFormattedSections(sections, analysis.formattedSections, { companyIntroData: companyIntroData || analysis.companyIntroData, title }),
    clearedSections: normalizeValidatedClearSections(analysis.clearedSections)
      .filter((section) => !String(sections?.[section] || "").trim()),
    tags: Array.from(new Set([type, material.channel || options.channel, "AI 草稿", ...(specifiedCompany ? ["指定公司"] : []), ...extraDraftTags(material, options)].filter(Boolean))),
    renderMode: material.renderMode || material.researchPlan?.renderMode || "",
    researchTemplate: material.researchTemplate || material.researchPlan?.template || "",
    researchPlan: material.researchPlan || null,
    ...resolveDraftDispositionPatch(material, options),
    ...(analysis.modelCheckpointWarnings?.length ? { modelCheckpointWarnings: structuredClone(analysis.modelCheckpointWarnings) } : {}),
    translationProvenance: analysis.translationProvenance || null,
    generationState: normalizeGenerationState(analysis.generationState),
    fieldEvidence,
    sourceIds: [sourceId],
    confidence: analysis.confidence ? `置信度 ${analysis.confidence}` : (material.text ? "置信度 0.78" : "置信度 0.42"),
    createdAt
  };
  if (type === "公司" && fieldEvidence.length) {
    draft.claims = claimsFromCompanyFieldEvidence(draft, fieldEvidence);
    draft.claimSummary = summarizeClaims(draft.claims);
  }
  return draft;
}

function resolveDraftDispositionPatch(material = {}, options = {}) {
  const blocked = material.autoPublishEligible === false
    || material.requiresHumanReview === true
    || options.publishPolicy?.requiresHumanReview === true;
  return { status: blocked ? "blocked" : "草稿" };
}

function normalizeGenerationState(value = null) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const timeoutFailures = Math.max(0, Number(value.timeoutFailures) || 0);
  const circuitOpen = value.open === true || value.circuitOpen === true;
  const budgetExceeded = value.budgetExceeded === true;
  const status = value.status === "incomplete" || circuitOpen || budgetExceeded
    ? "incomplete"
    : (value.status === "degraded" || timeoutFailures > 0 ? "degraded" : "complete");
  return {
    status,
    timeoutFailures,
    circuitOpen,
    budgetExceeded,
    maxConsecutiveTimeouts: Math.max(0, Number(value.maxConsecutiveTimeouts) || 0)
  };
}

function extraDraftTags(material = {}, options = {}) {
  if (!isUsCompanyRadarMaterial(material, options)) return [];
  return Array.isArray(options.tags) ? options.tags : [];
}

function isUsCompanyRadarMaterial(material = {}, options = {}) {
  const markers = [
    material.origin,
    material.jobOrigin,
    material.channel,
    material.sourceType,
    material.uploader,
    options.origin,
    options.jobOrigin,
    options.channel,
    options.sourceType,
    options.uploader,
    ...(Array.isArray(material.tags) ? material.tags : []),
    ...(Array.isArray(options.tags) ? options.tags : [])
  ].map((value) => String(value || "").trim().toLowerCase());
  return markers.some((value) => value === "us" || value.includes("us_company") || value.includes("us公司") || value.includes("us雷达"));
}

module.exports = { buildSourceRecord, buildSupportingSourceRecord, buildDraftRecord, buildSourceFingerprint, normalizeGenerationState };
