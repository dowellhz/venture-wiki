const crypto = require("node:crypto");
const { normalizeSourceLocator } = require("./source-locator.js");

function normalizeClaim(input = {}) {
  const entityId = text(input.entityId);
  const entityType = text(input.entityType);
  const claimType = text(input.claimType || input.factType || input.fieldKey);
  const fieldKey = text(input.fieldKey || claimType);
  const value = normalizeClaimValue(input.value ?? input.normalizedValue ?? "");
  const sourceRefs = dedupeSourceRefs(input.sourceRefs || []);
  return {
    id: text(input.id) || buildClaimId({ entityId, entityType, claimType, fieldKey, value, sourceRefs }),
    entityId,
    entityType,
    claimType,
    fieldKey,
    label: text(input.label || input.fieldLabel || claimType),
    value,
    status: normalizeClaimStatus(input.status),
    confidence: normalizeConfidence(input.confidence),
    sourceRefs,
    metadata: input.metadata && typeof input.metadata === "object" ? { ...input.metadata } : {}
  };
}

function claimsFromCompanyFieldEvidence(entry = {}, fieldEvidence = entry.fieldEvidence || []) {
  return (Array.isArray(fieldEvidence) ? fieldEvidence : []).map((field) => normalizeClaim({
    entityId: entry.id || "",
    entityType: "公司",
    claimType: "company_field",
    fieldKey: field.fieldKey || field.fieldLabel || "",
    label: field.fieldLabel || field.fieldKey || "",
    value: resolveCompanyFieldValue(entry, field),
    status: field.status || "pending",
    confidence: confidenceFromEvidenceStatus(field.status),
    sourceRefs: (Array.isArray(field.sources) ? field.sources : []).map((source) => normalizeSourceRef({
      sourceId: source.sourceId,
      title: source.sourceTitle || source.title,
      url: source.url,
      quote: source.quote,
      locator: source.locator,
      pageNumber: source.pageNumber,
      sectionTitle: source.sectionTitle,
      sectionNumber: source.sectionNumber,
      sourceTrust: source.sourceTrust,
      evidenceId: source.evidenceId
    })),
    metadata: {
      reasons: Array.isArray(field.reasons) ? field.reasons : [],
      conflicts: Array.isArray(field.conflicts) ? field.conflicts : []
    }
  }));
}

function claimsFromPersonFacts(entry = {}, facts = entry.personFacts || [], evidence = entry.evidence || []) {
  const evidenceById = new Map((Array.isArray(evidence) ? evidence : []).map((item) => [text(item.id), item]));
  return (Array.isArray(facts) ? facts : []).map((fact) => {
    const sourceRefs = (Array.isArray(fact.evidenceIds) ? fact.evidenceIds : [])
      .map((evidenceId) => evidenceById.get(text(evidenceId)) || { id: evidenceId })
      .map((item) => normalizeSourceRef({
        evidenceId: item.id,
        sourceId: item.sourceId || item.sourceEntryId,
        title: item.title || item.sourceName,
        url: item.url,
        quote: item.excerpt,
        locator: item.locator,
        pageNumber: item.pageNumber,
        sectionTitle: item.sectionTitle,
        sectionNumber: item.sectionNumber,
        sourceType: item.sourceType,
        sourceName: item.sourceName,
        claimPath: item.metadata?.claimPath || item.claimPath
      }));
    return normalizeClaim({
      id: fact.id,
      entityId: entry.id || fact.personId || "",
      entityType: "人物",
      claimType: fact.factType,
      fieldKey: fact.factType,
      label: fact.factType,
      value: fact.normalizedValue || fact.value || {},
      status: fact.status,
      confidence: fact.confidence,
      sourceRefs,
      metadata: {
        personId: fact.personId || entry.id || "",
        createdAt: fact.createdAt || "",
        updatedAt: fact.updatedAt || ""
      }
    });
  });
}

function normalizeSourceRef(input = {}) {
  const locator = normalizeSourceLocator(input);
  return {
    evidenceId: text(input.evidenceId || input.id),
    sourceId: text(input.sourceId),
    title: text(input.title || input.sourceTitle || input.sourceName),
    url: text(input.url),
    quote: text(input.quote || input.excerpt),
    sourceType: text(input.sourceType),
    sourceName: text(input.sourceName),
    sourceTrust: text(input.sourceTrust),
    claimPath: text(input.claimPath),
    ...(locator ? { locator } : {})
  };
}

function dedupeSourceRefs(sourceRefs = []) {
  const seen = new Set();
  const result = [];
  for (const ref of sourceRefs.map(normalizeSourceRef)) {
    const key = [
      ref.evidenceId,
      ref.sourceId,
      ref.url,
      ref.quote.slice(0, 160),
      ref.claimPath,
      JSON.stringify(ref.locator || null)
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(ref);
  }
  return result;
}

function resolveCompanyFieldValue(entry = {}, field = {}) {
  if (field.value !== undefined) return field.value;
  const fieldKey = text(field.fieldKey);
  const label = text(field.fieldLabel);
  if (fieldKey === "summary" || label === "摘要") return entry.summary || "";
  return entry.sections?.[fieldKey] || entry.sections?.[label] || "";
}

function normalizeClaimValue(value) {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map((item) => normalizeClaimValue(item));
  if (typeof value === "object") return { ...value };
  return text(value);
}

function normalizeClaimStatus(status) {
  const normalized = text(status).toLowerCase();
  if (["accepted", "verified", "single"].includes(normalized)) return "accepted";
  if (["rejected", "blocked"].includes(normalized)) return "rejected";
  if (["conflict", "conflicted"].includes(normalized)) return "conflicted";
  if (["weak", "pending", "candidate_ready"].includes(normalized)) return "pending";
  return normalized || "pending";
}

function confidenceFromEvidenceStatus(status) {
  const normalized = text(status).toLowerCase();
  if (normalized === "verified") return 0.9;
  if (normalized === "single") return 0.75;
  if (normalized === "conflict") return 0.45;
  if (normalized === "weak") return 0.35;
  return 0.5;
}

function normalizeConfidence(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0.5;
  return Math.max(0, Math.min(1, number));
}

function buildClaimId({ entityId, entityType, claimType, fieldKey, value, sourceRefs }) {
  const sourceRefIdentities = Array.from(new Set(sourceRefs.map((ref) => JSON.stringify({
    evidenceId: ref.evidenceId,
    sourceId: ref.sourceId,
    url: ref.url,
    quote: ref.quote,
    claimPath: ref.claimPath
  })))).sort();
  return `claim_${stableHash(JSON.stringify({ entityId, entityType, claimType, fieldKey, value, sourceRefIdentities }))}`;
}

function stableHash(value) {
  return crypto.createHash("sha1").update(String(value || "")).digest("hex").slice(0, 20);
}

function text(value) {
  return String(value || "").trim();
}

module.exports = {
  claimsFromCompanyFieldEvidence,
  claimsFromPersonFacts,
  dedupeSourceRefs,
  normalizeClaim,
  normalizeSourceRef
};
