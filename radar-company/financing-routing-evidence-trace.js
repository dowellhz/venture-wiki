"use strict";
const { buildPipelineInputRevision } = require("../shared/pipeline-stage-checkpoint-service.js");
const VERSION = "financing-routing-evidence-v1";
function buildFinancingRoutingEvidenceTrace({ candidate, sources = [], sourceText = "", locationEvidence = [], now }) {
  const refs = [{ id: candidate.id, url: candidate.sourceUrl, publishedAt: candidate.sourcePublishedAt }, ...sources]
    .map((source) => ({ id: source.id || "", url: source.url || source.sourceUrl || "",
      publishedAt: source.publishedAt || source.sourcePublishedAt || "", fetchedAt: source.fetchedAt || source.createdAt || "" }))
    .filter((source) => source.url || source.id);
  const inputRevision = buildPipelineInputRevision({ sourceText, refs, locationEvidence, version: VERSION });
  const previous = candidate.entityRoutingReview;
  return { version: VERSION, inputRevision, sources: refs, locationHints: locationEvidence,
    sourceChars: sourceText.length, reviewedAt: now, status: "running",
    attempts: previous?.inputRevision === inputRevision ? Number(previous.attempts || 0) + 1 : 1,
    maxAttempts: 2, nextAction: "evaluate_entity_sources" };
}
module.exports = { buildFinancingRoutingEvidenceTrace };
