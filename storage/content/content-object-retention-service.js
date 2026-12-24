"use strict";

const { Result } = require("../../shared/result.js");
const { collectObjectReferences } = require("../../ops/state-storage-risk-service.js");

function createContentObjectRetentionService({ referenceStore, fileStore, readFallbackState = async () => null,
  collectFallbackReferences = collectObjectReferences, config, now = Date.now }) {
  validateDependencies(referenceStore, fileStore, config);

  async function preview() {
    if (!config.enabled) return Result.ok({ skipped: true, reason: "disabled" });
    const snapshot = await readReferences();
    const [live, quarantined] = await Promise.all([
      fileStore.listLiveObjects(), fileStore.listQuarantinedObjects()
    ]);
    return Result.ok(buildPlan({ snapshot, live, quarantined, nowMs: now(), config }));
  }

  async function cleanup() {
    if (!config.enabled) return Result.ok({ skipped: true, reason: "disabled" });
    const before = await readReferences();
    const nowMs = now();
    const [live, isolated] = await Promise.all([
      fileStore.listLiveObjects(), fileStore.listQuarantinedObjects()
    ]);
    const skipped = [];
    const purgePlan = selectCandidates(isolated, before.references,
      nowMs - config.quarantineAgeMs, config);
    // A second authoritative scan protects references committed after the first inventory.
    const after = await readReferences();
    const deleted = [];
    for (const item of purgePlan.items) {
      if (after.references.has(item.ref)) continue;
      const outcome = await fileStore.deleteQuarantinedObject(item.ref);
      if (outcome.ok) deleted.push(item);
      else skipped.push({ ...item, reason: outcome.reason });
    }
    const quarantinePlan = selectCandidates(live, after.references,
      nowMs - config.minimumAgeMs, config, deleted.length, sumBytes(deleted));
    const quarantined = [];
    for (const item of quarantinePlan.items) {
      const outcome = await fileStore.quarantineObject(item.ref, nowMs);
      (outcome.ok ? quarantined : skipped).push(outcome.ok ? item : { ...item, reason: outcome.reason });
    }
    return Result.ok({
      referenceScope: after.referenceScope,
      scannedReferences: after.references.size,
      scannedLive: live.length,
      scannedQuarantined: isolated.length,
      quarantinedFiles: quarantined.length,
      quarantinedBytes: sumBytes(quarantined),
      deletedFiles: deleted.length,
      deletedBytes: sumBytes(deleted),
      skipped,
      batchLimitReached: quarantinePlan.limitReached || purgePlan.limitReached
    });
  }

  async function readReferences() {
    const database = await referenceStore.readContentObjectReferences({ maxReferences: config.maxReferences });
    if (!database?.ok) throw Object.assign(new Error(database?.error || "Content object reference scan failed"), {
      code: database?.code || "CONTENT_OBJECT_REFERENCE_SCAN_FAILED"
    });
    const references = new Set(database.references || []);
    let fallbackIncluded = false;
    const fallback = await readFallbackState();
    if (fallback && typeof fallback === "object") {
      collectFallbackReferences(fallback, references);
      fallbackIncluded = true;
    }
    let localRecoveryIncluded = false;
    if (typeof fileStore.listProtectedReferences === "function") {
      const remaining = config.maxReferences - references.size;
      const protectedReferences = await fileStore.listProtectedReferences({ maxReferences: Math.max(1, remaining) });
      for (const ref of protectedReferences || []) references.add(ref);
      localRecoveryIncluded = true;
    }
    if (references.size > config.maxReferences) {
      throw referenceOverflow();
    }
    const scopes = [database.referenceScope || "postgres-current-schema"];
    if (fallbackIncluded) scopes.push("state-snapshot");
    if (localRecoveryIncluded) scopes.push("local-recovery");
    return { references, referenceScope: scopes.join("+") };
  }

  return { preview, cleanup };
}

function referenceOverflow() {
  return Object.assign(new Error("Content object reference scan exceeded its safety limit"), {
    code: "CONTENT_OBJECT_REFERENCE_LIMIT_EXCEEDED"
  });
}

function buildPlan({ snapshot, live, quarantined, nowMs, config }) {
  const liveCandidates = selectCandidates(live, snapshot.references, nowMs - config.minimumAgeMs, config);
  const purgeCandidates = selectCandidates(quarantined, snapshot.references, nowMs - config.quarantineAgeMs, config);
  return {
    mode: "dry-run",
    deletionAuthorized: false,
    referenceScope: snapshot.referenceScope,
    scannedReferences: snapshot.references.size,
    scannedLive: live.length,
    scannedQuarantined: quarantined.length,
    quarantineCandidates: liveCandidates.items.length,
    quarantineBytes: liveCandidates.bytes,
    deletionCandidates: purgeCandidates.items.length,
    deletionBytes: purgeCandidates.bytes,
    candidates: {
      quarantine: liveCandidates.items.map(({ ref, bytes }) => ({ ref, bytes })),
      delete: purgeCandidates.items.map(({ ref, bytes }) => ({ ref, bytes }))
    },
    batchLimitReached: liveCandidates.limitReached || purgeCandidates.limitReached
  };
}

function selectCandidates(files, references, cutoff, config, consumedCount = 0, consumedBytes = 0) {
  const items = [];
  let bytes = 0;
  let limitReached = false;
  for (const item of files) {
    if (references.has(item.ref) || item.modifiedAtMs > cutoff) continue;
    if (consumedCount + items.length >= config.batchSize || consumedBytes + bytes + item.bytes > config.maxBytes) {
      limitReached = true;
      break;
    }
    items.push(item);
    bytes += item.bytes;
  }
  return { items, bytes, limitReached };
}

function validateDependencies(referenceStore, fileStore, config) {
  if (typeof referenceStore?.readContentObjectReferences !== "function") throw new TypeError("referenceStore is required");
  for (const method of ["listLiveObjects", "listQuarantinedObjects", "quarantineObject", "deleteQuarantinedObject"]) {
    if (typeof fileStore?.[method] !== "function") throw new TypeError(`fileStore.${method} is required`);
  }
  for (const key of ["minimumAgeMs", "quarantineAgeMs", "batchSize", "maxBytes", "maxReferences"]) {
    if (!Number.isSafeInteger(config?.[key]) || config[key] < 1) throw new TypeError(`Invalid content object retention ${key}`);
  }
}

function sumBytes(items) { return items.reduce((total, item) => total + item.bytes, 0); }

module.exports = { createContentObjectRetentionService };
