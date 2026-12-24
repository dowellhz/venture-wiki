"use strict";

const { Result } = require("../../shared/result.js");

function createFinancingSourceAcknowledgementRetentionService({ fileStore, config, now = Date.now }) {
  if (typeof fileStore?.listAcknowledgementCompactionCandidates !== "function"
    || typeof fileStore?.compactAcknowledgementRecord !== "function") throw new TypeError("financing source acknowledgement fileStore is required");
  const options = {
    minimumAgeMs: config?.minimumAgeMs,
    limit: config?.batchSize,
    maxBytes: config?.maxBytes
  };
  if (![options.minimumAgeMs, options.limit, options.maxBytes].every(Number.isSafeInteger)
    || options.minimumAgeMs < 86400000 || options.limit < 1 || options.limit > 1000 || options.maxBytes < 1) {
    throw new TypeError("financing source acknowledgement retention config is invalid");
  }

  async function preview() {
    if (config.enabled === false) return Result.ok({ skipped: true, reason: "disabled" });
    const plan = await readPlan();
    return Result.ok({ dryRun: true, ...summarize(plan), compacted: 0 });
  }

  async function cleanup() {
    if (config.enabled === false) return Result.ok({ skipped: true, reason: "disabled" });
    const plan = await readPlan();
    const outcomes = [];
    for (const item of plan.items) outcomes.push(await fileStore.compactAcknowledgementRecord(item));
    const compacted = outcomes.filter(item => item.compacted);
    return Result.ok({ dryRun: false, ...summarize(plan), compacted: compacted.length,
      bytesBefore: compacted.reduce((sum, item) => sum + item.bytesBefore, 0),
      bytesAfter: compacted.reduce((sum, item) => sum + item.bytesAfter, 0), outcomes });
  }

  function readPlan() {
    return fileStore.listAcknowledgementCompactionCandidates({ ...options, nowMs: now() });
  }
  return { preview, cleanup };
}

function summarize(plan) {
  return { scanned: plan.scanned, eligible: plan.items.length,
    selectedBytes: plan.selectedBytes, limitReached: plan.limitReached };
}

module.exports = { createFinancingSourceAcknowledgementRetentionService };
