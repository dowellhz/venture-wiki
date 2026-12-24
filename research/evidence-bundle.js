"use strict";

const { createHash } = require("node:crypto");
const { createArtifactReference } = require("../core/contracts/message-envelope.js");

const EVIDENCE_BUNDLE_SCHEMA_VERSION = 1;

function createEvidenceBundle(input = {}) {
  const collectedAt = normalizeTimestamp(input.collectedAt, "collectedAt");
  const subject = normalizeSubject(input.subject);
  const provenance = normalizeProvenance(input.provenance);
  const sources = normalizeSources(input.sources, collectedAt);
  const sourceIds = new Set(sources.map((source) => source.id));
  const sourceIdByUrl = new Map(sources.filter((source) => source.url).map((source) => [source.url, source.id]));
  const claims = normalizeClaims(input.claims, sourceIds, sourceIdByUrl);
  const conflicts = normalizeConflicts(input.conflicts, sourceIds);
  const inputRevision = clean(input.inputRevision);
  const bundleId = clean(input.bundleId) || buildBundleId({ subject, provenance, inputRevision });
  const bundle = {
    schemaVersion: EVIDENCE_BUNDLE_SCHEMA_VERSION,
    bundleId,
    inputRevision,
    subject,
    provenance,
    collectedAt,
    sources,
    claims,
    conflicts,
    completeness: normalizeCompleteness(input.completeness, sources, claims, conflicts),
    budget: normalizeBudget(input.budget),
    artifactRefs: normalizeArtifactRefs(input.artifactRefs)
  };
  return deepFreeze(bundle);
}

function createEvidenceBundleArtifact(input = {}) {
  const bundle = createEvidenceBundle(input);
  const serialized = stableSerialize(bundle);
  const contentHash = `sha256:${createHash("sha256").update(serialized).digest("hex")}`;
  const artifactRef = createArtifactReference({
    artifactId: input.artifactId || `evidence-bundle:${bundle.bundleId}`,
    kind: "research-evidence-bundle",
    revision: input.artifactRevision ?? 1,
    contentHash,
    bytes: Buffer.byteLength(serialized),
    contentType: "application/json",
    schemaVersion: EVIDENCE_BUNDLE_SCHEMA_VERSION
  });
  return Object.freeze({ bundle, artifactRef });
}

function verifyEvidenceBundleArtifact(bundle, artifactRef) {
  const normalizedRef = createArtifactReference(artifactRef);
  const normalizedBundle = createEvidenceBundle(bundle);
  const serialized = stableSerialize(normalizedBundle);
  const contentHash = `sha256:${createHash("sha256").update(serialized).digest("hex")}`;
  return normalizedRef.contentHash === contentHash
    && normalizedRef.bytes === Buffer.byteLength(serialized)
    && normalizedRef.schemaVersion === EVIDENCE_BUNDLE_SCHEMA_VERSION;
}

function normalizeSubject(value = {}) {
  const kind = identifier(value.kind || "unknown", "subject.kind");
  const id = clean(value.id);
  const name = clean(value.name);
  if (!id && !name) throw new Error("evidence subject id or name is required");
  return compact({ kind, id: id || undefined, name: name || undefined });
}

function normalizeProvenance(value = {}) {
  return {
    producer: identifier(value.producer || "research", "provenance.producer"),
    strategy: identifier(value.strategy || "unspecified", "provenance.strategy"),
    providers: unique(value.providers).map((provider) => identifier(provider, "provenance.providers")),
    designVersion: clean(value.designVersion),
    promptVersion: clean(value.promptVersion),
    modelRevision: clean(value.modelRevision)
  };
}

function normalizeSources(values = [], collectedAt) {
  const result = [];
  const indexes = new Map();
  for (const value of Array.isArray(values) ? values : []) {
    const url = clean(value?.url || value?.sourceUrl);
    const id = clean(value?.id || value?.sourceId) || derivedId("source", url);
    if (!id) continue;
    const sourceType = sourceTypeIdentifier(value?.sourceType || value?.kind || "web");
    const excerpts = normalizeExcerpts(value?.excerpts || excerptValues(value));
    const source = compact({
      id,
      url: url || undefined,
      title: clean(value?.title) || undefined,
      publisher: clean(value?.publisher || value?.sourceName),
      publishedAt: optionalTimestamp(value?.publishedAt, "source.publishedAt") || "",
      retrievedAt: optionalTimestamp(value?.retrievedAt, "source.retrievedAt") || collectedAt,
      sourceType,
      sourceTrust: clean(value?.sourceTrust || value?.trust) || undefined,
      relevance: normalizeRelevance(value?.relevance || value?.entityRelevance),
      excerpts: excerpts.length ? excerpts : undefined,
      contentRef: value?.contentRef ? createArtifactReference(value.contentRef) : undefined
    });
    const key = url || id;
    if (indexes.has(key)) {
      const index = indexes.get(key);
      result[index] = mergeSource(result[index], source);
    } else {
      indexes.set(key, result.length);
      result.push(source);
    }
  }
  return result;
}

function normalizeClaims(values = [], sourceIds, sourceIdByUrl) {
  return (Array.isArray(values) ? values : []).map((value) => {
    const text = clean(value?.text || value?.claim || value?.summary);
    if (!text) return null;
    const ids = unique([
      ...unique(value?.sourceIds),
      ...unique(value?.sourceUrls).map((url) => sourceIdByUrl.get(url)).filter(Boolean)
    ]).filter((id) => sourceIds.has(id));
    return compact({
      id: clean(value?.id) || derivedId("claim", `${value?.domain || value?.section || ""}|${text}`),
      text,
      domain: clean(value?.domain || value?.section) || undefined,
      confidence: normalizeConfidence(value?.confidence),
      sourceIds: ids,
      inference: Boolean(value?.inference)
    });
  }).filter(Boolean);
}

function normalizeConflicts(values = [], sourceIds) {
  return (Array.isArray(values) ? values : []).map((value) => {
    const description = clean(value?.description || value?.reason || value?.message);
    if (!description) return null;
    return compact({
      id: clean(value?.id) || derivedId("conflict", description),
      field: clean(value?.field || value?.domain) || undefined,
      description,
      sourceIds: unique(value?.sourceIds).filter((id) => sourceIds.has(id)),
      status: identifier(value?.status || "open", "conflict.status")
    });
  }).filter(Boolean);
}

function normalizeCompleteness(value = {}, sources, claims, conflicts) {
  return {
    status: identifier(value.status || inferCompleteness(sources, conflicts), "completeness.status"),
    sourceCount: sources.length,
    claimCount: claims.length,
    conflictCount: conflicts.length,
    gaps: unique(value.gaps).slice(0, 100)
  };
}

function normalizeBudget(value = {}) {
  return compact({
    searchCalls: nonNegative(value.searchCalls),
    fetchCalls: nonNegative(value.fetchCalls),
    modelCalls: nonNegative(value.modelCalls),
    elapsedMs: nonNegative(value.elapsedMs),
    tokenCount: nonNegative(value.tokenCount),
    exhausted: Boolean(value.exhausted) || undefined
  });
}

function normalizeArtifactRefs(values = []) {
  return (Array.isArray(values) ? values : []).map(createArtifactReference);
}

function normalizeRelevance(value = {}) {
  if (!value || typeof value !== "object") return undefined;
  const decision = clean(value.decision || value.evidenceState);
  const confidence = Number(value.confidence);
  const result = compact({
    decision: decision || undefined,
    confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : undefined,
    reason: clean(value.reason) || undefined
  });
  return Object.keys(result).length ? result : undefined;
}

function normalizeExcerpts(values = []) {
  return (Array.isArray(values) ? values : []).slice(0, 20).map((value) => {
    const text = clean(typeof value === "string" ? value : value?.text || value?.quote || value?.excerpt);
    if (!text) return null;
    return compact({
      text: text.slice(0, 2000),
      locator: clean(value?.locator || value?.sourcePath) || undefined,
      claimIds: unique(value?.claimIds)
    });
  }).filter(Boolean);
}

function excerptValues(value = {}) {
  const text = value.excerpt || value.quote || value.searchSummary || value.summary
    || value.rawText || value.text;
  return text ? [{ text }] : [];
}

function mergeSource(left, right) {
  return compact({
    ...left,
    ...right,
    id: left.id,
    excerpts: uniqueObjects([...(left.excerpts || []), ...(right.excerpts || [])])
  });
}

function buildBundleId({ subject, provenance, inputRevision }) {
  return `evidence_${createHash("sha256")
    .update(stableSerialize({ subject, producer: provenance.producer, strategy: provenance.strategy, inputRevision }))
    .digest("hex").slice(0, 24)}`;
}

function inferCompleteness(sources, conflicts) {
  if (!sources.length) return "empty";
  return conflicts.length ? "conflicted" : "collected";
}

function derivedId(prefix, value) {
  const normalized = clean(value);
  return normalized
    ? `${prefix}_${createHash("sha256").update(normalized).digest("hex").slice(0, 20)}`
    : "";
}

function stableSerialize(value) {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`;
  if (!value || typeof value !== "object") return JSON.stringify(value);
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(",")}}`;
}

function normalizeTimestamp(value, label) {
  const timestamp = optionalTimestamp(value, label);
  if (!timestamp) throw new Error(`${label} is required`);
  return timestamp;
}

function optionalTimestamp(value, label) {
  if (value === undefined || value === null || value === "") return undefined;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${label} must be a valid timestamp`);
  return date.toISOString();
}

function identifier(value, label) {
  const normalized = clean(value).toLowerCase().replace(/\s+/g, "-");
  if (!/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(normalized)) {
    throw new Error(`${label} must use a stable lowercase identifier`);
  }
  return normalized;
}

function sourceTypeIdentifier(value) {
  const normalized = clean(value).toLowerCase().replace(/[\s/]+/g, "-");
  return /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(normalized) ? normalized : "other";
}

function normalizeConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0.5;
}

function nonNegative(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function unique(values = []) {
  return [...new Set((Array.isArray(values) ? values : [values]).map(clean).filter(Boolean))];
}

function uniqueObjects(values) {
  const seen = new Set();
  return values.filter((value) => {
    const key = stableSerialize(value);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function compact(value) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

module.exports = {
  EVIDENCE_BUNDLE_SCHEMA_VERSION,
  createEvidenceBundle,
  createEvidenceBundleArtifact,
  verifyEvidenceBundleArtifact
};
