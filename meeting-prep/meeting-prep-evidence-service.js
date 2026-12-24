"use strict";

const {
  createEvidenceBundleArtifact
} = require("../research/evidence-bundle.js");

function createMeetingPrepEvidenceService({ now = () => new Date().toISOString() } = {}) {
  function normalizeResearchBundle(bundle = {}, metadata = {}) {
    const sources = dedupeSources(collectSources(bundle), now);
    const sourceByUrl = new Map(sources.map((source) => [source.url, source.id]));
    const claims = collectClaims(bundle).map((claim) => ({
      text: clean(claim.text || claim.claim || claim.summary),
      domain: clean(claim.domain || claim.section),
      confidence: normalizeConfidence(claim.confidence),
      sourceIds: unique((claim.sourceIds || []).concat(
        (claim.sourceUrls || []).map((url) => sourceByUrl.get(clean(url))).filter(Boolean)
      )),
      inference: Boolean(claim.inference)
    })).filter((claim) => claim.text);
    const conflicts = Array.isArray(metadata.conflicts) ? metadata.conflicts : [];
    return createEvidenceBundleArtifact({
      bundleId: metadata.bundleId,
      inputRevision: metadata.inputRevision,
      collectedAt: metadata.collectedAt || now(),
      subject: metadata.subject || { kind: "meeting-prep", name: metadata.subjectName || "unresolved" },
      provenance: {
        producer: "meeting-prep",
        strategy: metadata.strategy || "hybrid-research",
        providers: metadata.providers || [],
        designVersion: metadata.designVersion || "meeting-prep-pipeline-v2",
        promptVersion: metadata.promptVersion || "",
        modelRevision: metadata.modelRevision || ""
      },
      sources,
      claims,
      conflicts,
      completeness: {
        status: metadata.completenessStatus,
        gaps: metadata.gaps || []
      },
      budget: metadata.budget || {},
      artifactRefs: metadata.artifactRefs || []
    });
  }
  return { normalizeResearchBundle };
}

function collectSources(bundle) {
  return Object.values(bundle).flatMap((value) => {
    if (Array.isArray(value)) return value.flatMap((item) => item?.sources || []);
    return value?.sources || [];
  });
}

function collectClaims(bundle) {
  return Object.entries(bundle).flatMap(([domain, value]) => {
    const items = Array.isArray(value) ? value : [value];
    return items.flatMap((item) => (item?.claims || []).map((claim) => ({ domain, ...claim })));
  });
}

function dedupeSources(sources, now) {
  const byKey = new Map();
  for (const source of sources) {
    const url = clean(source?.url || source?.sourceUrl);
    const id = clean(source?.id || source?.sourceId || (url ? `url:${url}` : ""));
    if (!id) continue;
    const authority = normalizeAuthority(source.authority);
    const normalized = {
      id,
      url,
      title: clean(source.title),
      publisher: clean(source.publisher || source.sourceName),
      publishedAt: normalizeDate(source.publishedAt),
      retrievedAt: normalizeDate(source.retrievedAt) || now(),
      sourceType: clean(source.sourceType || "web"),
      ...(authority ? { authority } : {})
    };
    const key = url || id;
    if (!byKey.has(key)) byKey.set(key, normalized);
  }
  return [...byKey.values()];
}

function normalizeAuthority(value = {}) {
  if (!value || typeof value !== "object") return null;
  const kind = clean(value.kind);
  const level = clean(value.level);
  const score = Number(value.score || 0);
  return kind || level ? { kind, level, score: Number.isFinite(score) ? score : 0 } : null;
}

function normalizeConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0.5;
}

function normalizeDate(value) {
  const date = new Date(value || "");
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function unique(values = []) {
  return [...new Set(values.map(clean).filter(Boolean))];
}

module.exports = { createMeetingPrepEvidenceService };
