"use strict";
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { assertCheckpointPersisted } = require("../shared/pipeline-checkpoint-contract.js");

const VERSION = 1;
const clone = value => JSON.parse(JSON.stringify(value));
const hash = value => createHash("sha256").update(stableSerialize(value)).digest("hex");

function publicationRequestIdentity(payload, context) {
  const { background, ...input } = payload;
  return { version: VERSION, jobId: context.executionLease?.jobId || "", inputHash: hash(input) };
}

function restorePublicationCheckpoint(context) {
  const saved = context.checkpointData?.ingestPublication;
  if (!saved) return null;
  const identity = context.ingestPublicationIdentity;
  if (!identity?.jobId || saved.version !== VERSION || saved.jobId !== identity.jobId
    || saved.inputHash !== identity.inputHash || !Array.isArray(saved.ingestResults)
    || !saved.ingestResults.length || !saved.state || saved.contentHash !== hash({ state: saved.state, ingestResults: saved.ingestResults })) {
    throw Object.assign(new Error("发布 checkpoint 与当前任务或输入不兼容，保留已有产物并等待核对"), {
      code: "INGEST_PUBLICATION_CHECKPOINT_CONFLICT", retryable: false
    });
  }
  return clone(saved);
}

async function savePublicationCheckpoint(context, state, ingestResults) {
  const identity = context.ingestPublicationIdentity;
  if (!identity?.jobId || typeof context.checkpoint !== "function") return;
  // Only replay approvals that have durable transaction receipts. Pending drafts
  // in the same batch retain their stable identity and existing ownership guards.
  if (!ingestResults.some(result => result.autoApproval?.ok && result.autoApproval.publicationEffects)
    || ingestResults.some(result => result.autoApproval?.ok && !result.autoApproval.publicationEffects)) return;
  const entryIds = new Set(ingestResults.map(result => result.autoApproval?.entryId).filter(Boolean));
  const entries = (state.entries || []).filter(entry => entryIds.has(entry.id));
  if (entries.length !== entryIds.size) throw new Error("发布 checkpoint 缺少目标条目");
  const sourceIds = new Set(ingestResults.flatMap(result => [result.source?.id,
    ...(result.draft?.sourceIds || []), ...(result.sources || []).map(source => source.id)]).filter(Boolean));
  for (const entry of entries) for (const id of entry.sourceIds || []) sourceIds.add(id);
  const snapshot = clone({
    state: { entries, sources: (state.sources || []).filter(source => sourceIds.has(source.id)),
      drafts: ingestResults.map(result => result.draft).filter(Boolean),
      pipeline: ingestResults.map(result => result.pipelineItem).filter(Boolean) },
    ingestResults
  });
  const saved = { ...identity, ...snapshot, contentHash: hash(snapshot) };
  assertCheckpointPersisted(await context.checkpoint({ ingestPublication: clone(saved) }));
  context.checkpointData = { ...context.checkpointData, ingestPublication: saved };
}

module.exports = { publicationRequestIdentity, restorePublicationCheckpoint, savePublicationCheckpoint };
