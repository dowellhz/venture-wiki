"use strict";

const { isDeepStrictEqual } = require("node:util");

const RECORD_COLLECTIONS = Object.freeze(["entries", "drafts", "sources", "pipeline"]);
const PROJECTION_KEYS = Object.freeze(["companyTaxonomy", "draftCount"]);

function mergeIngestStateTargets({ baseline = {}, current = {}, latest = {} } = {}) {
  const next = cloneSnapshot(latest) || {};
  const targets = [];
  for (const collection of RECORD_COLLECTIONS) {
    const merged = mergeRecordCollection({
      collection,
      baseline: baseline?.[collection],
      current: current?.[collection],
      latest: latest?.[collection]
    });
    next[collection] = merged.records;
    targets.push(...merged.targets);
  }
  for (const key of changedProjectionKeys(baseline, current)) {
    applyProjectionChange({ next, baseline, current, latest, key });
    targets.push({ targetType: "projection", targetId: key });
  }
  return { state: next, targets };
}

function mergeRecordCollection({ collection, baseline, current, latest }) {
  const baselineRecords = normalizeRecords(baseline, collection, "baseline");
  const currentRecords = normalizeRecords(current, collection, "current");
  const latestRecords = normalizeRecords(latest, collection, "latest");
  const baselineById = recordsById(baselineRecords);
  const currentById = recordsById(currentRecords);
  const latestById = recordsById(latestRecords);
  const changedIds = Array.from(new Set([...baselineById.keys(), ...currentById.keys()]))
    .filter((id) => !isDeepStrictEqual(baselineById.get(id), currentById.get(id)));
  const changed = new Set(changedIds);
  for (const id of changedIds) {
    assertTargetUnchanged({
      label: `${collection}:${id}`,
      baseline: baselineById.get(id),
      current: currentById.get(id),
      latest: latestById.get(id)
    });
  }
  const additions = currentRecords.filter((record) => (
    changed.has(record.id) && !baselineById.has(record.id) && !latestById.has(record.id)
  ));
  const records = latestRecords
    .filter((record) => !(changed.has(record.id) && !currentById.has(record.id)))
    .map((record) => changed.has(record.id) && currentById.has(record.id)
      ? cloneSnapshot(currentById.get(record.id))
      : record);
  return {
    records: [...additions.map(cloneSnapshot), ...records],
    targets: changedIds.map((targetId) => ({ targetType: collection, targetId }))
  };
}

function applyProjectionChange({ next, baseline, current, latest, key }) {
  const baselineHas = Object.hasOwn(baseline, key);
  const currentHas = Object.hasOwn(current, key);
  const latestHas = Object.hasOwn(latest, key);
  const baselineValue = baselineHas ? baseline[key] : undefined;
  const currentValue = currentHas ? current[key] : undefined;
  const latestValue = latestHas ? latest[key] : undefined;
  const latestMatchesCurrent = latestHas === currentHas && isDeepStrictEqual(latestValue, currentValue);
  const latestMatchesBaseline = latestHas === baselineHas && isDeepStrictEqual(latestValue, baselineValue);
  if (!latestMatchesCurrent && !latestMatchesBaseline) throw staleTargetError(`projection:${key}`);
  if (currentHas) next[key] = cloneSnapshot(currentValue);
  else delete next[key];
}

function assertTargetUnchanged({ label, baseline, current, latest }) {
  if (isDeepStrictEqual(latest, current) || isDeepStrictEqual(latest, baseline)) return;
  throw staleTargetError(label);
}

function changedProjectionKeys(baseline, current) {
  assertNoUnsupportedProjectionChanges(baseline, current);
  return PROJECTION_KEYS
    .filter((key) => (
      Object.hasOwn(baseline || {}, key) !== Object.hasOwn(current || {}, key)
      || !isDeepStrictEqual(baseline?.[key], current?.[key])
    ));
}

function assertNoUnsupportedProjectionChanges(baseline, current) {
  const allowed = new Set([...RECORD_COLLECTIONS, ...PROJECTION_KEYS]);
  const changedUnsupported = Array.from(new Set([...Object.keys(baseline || {}), ...Object.keys(current || {})]))
    .filter((key) => !allowed.has(key))
    .filter((key) => (
      Object.hasOwn(baseline || {}, key) !== Object.hasOwn(current || {}, key)
      || !isDeepStrictEqual(baseline?.[key], current?.[key])
    ));
  if (changedUnsupported.length) {
    throw new Error(`Unsupported local ingest projection target: ${changedUnsupported.sort().join(", ")}`);
  }
}

function normalizeRecords(records, collection, stage) {
  const normalized = Array.isArray(records) ? records : [];
  const invalid = normalized.find((record) => !String(record?.id || "").trim());
  if (invalid) throw new Error(`Local ingest ${stage} ${collection} contains a record without id.`);
  return normalized;
}

function recordsById(records) {
  return new Map(records.map((record) => [String(record.id), record]));
}

function staleTargetError(label) {
  return new Error(`State changed during long-running task; local ingest target ${label} changed.`);
}

function cloneSnapshot(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

module.exports = {
  cloneSnapshot,
  mergeIngestStateTargets
};
