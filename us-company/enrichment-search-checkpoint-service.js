"use strict";

const { assertCheckpointPersisted } = require("../shared/pipeline-checkpoint-contract.js");
const {
  createDurableSearchUnitCheckpointService
} = require("../shared/durable-search-unit-checkpoint-service.js");

const CHECKPOINT_VERSION = 1;
const DESIGN_VERSION = "us-company-enrichment-search-v1";
const MAX_SEARCH_UNITS = 128;
const MAX_SEARCH_UNIT_ATTEMPTS = 2;
const MAX_SEARCH_CHECKPOINT_BYTES = 512 * 1024;

function createUsCompanyEnrichmentSearchCheckpointService({
  context = {},
  taskId = "",
  searchRuntimeRevision = "unconfigured",
  now = () => new Date().toISOString()
} = {}) {
  let current = restoreCheckpoint(context.checkpointData?.usCompanyEnrichmentSearch, {
    taskId,
    searchRuntimeRevision,
    now
  });
  let persistenceQueue = Promise.resolve();
  const units = createDurableSearchUnitCheckpointService({
    readUnits: () => current.units,
    persistUnits: async nextUnits => persist({ ...current, units: nextUnits, updatedAt: now() }),
    serialize: action => enqueue(action),
    compact: compactSearchUnit,
    maxUnits: MAX_SEARCH_UNITS,
    maxAttempts: MAX_SEARCH_UNIT_ATTEMPTS,
    maxBytes: MAX_SEARCH_CHECKPOINT_BYTES,
    errorCode: "US_ENRICHMENT_SEARCH_BUDGET_EXHAUSTED",
    invalidCode: "US_ENRICHMENT_SEARCH_CHECKPOINT_INVALID",
    limitCode: "US_ENRICHMENT_SEARCH_CHECKPOINT_LIMIT",
    label: "US 候选搜索",
    now
  });
  for (const [key, unit] of Object.entries(current.units)) {
    units.validateUnit(unit, key.replace(/^unit_/, ""));
  }
  units.assertSize(current.units);

  function enqueue(action) {
    const operation = persistenceQueue.then(action);
    persistenceQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  async function persist(next) {
    if (typeof context.checkpoint !== "function") {
      throw invalidError("US 候选搜索 checkpoint 持久化接口缺失");
    }
    const result = await context.checkpoint({ usCompanyEnrichmentSearch: next });
    assertCheckpointPersisted(result);
    current = next;
    context.checkpointData = {
      ...(context.checkpointData || {}),
      usCompanyEnrichmentSearch: structuredClone(current)
    };
    return current;
  }

  return { current: () => structuredClone(current), run: units.run };
}

function restoreCheckpoint(value, { taskId, searchRuntimeRevision, now }) {
  const identity = {
    version: CHECKPOINT_VERSION,
    designVersion: DESIGN_VERSION,
    taskId: String(taskId || ""),
    searchRuntimeRevision: String(searchRuntimeRevision || "unconfigured")
  };
  if (value !== undefined) {
    validateCheckpoint(value);
    if (value.taskId === identity.taskId
      && value.searchRuntimeRevision === identity.searchRuntimeRevision) return structuredClone(value);
  }
  const timestamp = now();
  return { ...identity, units: {}, createdAt: timestamp, updatedAt: timestamp };
}

function validateCheckpoint(value) {
  if (value?.version !== CHECKPOINT_VERSION || value.designVersion !== DESIGN_VERSION
    || typeof value.taskId !== "string" || typeof value.searchRuntimeRevision !== "string"
    || !value.units || typeof value.units !== "object" || Array.isArray(value.units)) {
    throw invalidError("US 候选搜索 checkpoint 无效，需要显式核对");
  }
}

function compactSearchUnit(value, key = "", depth = 0) {
  if (depth > 12) return null;
  if (Array.isArray(value)) return value.slice(0, 32).map(item => compactSearchUnit(item, key, depth + 1));
  if (!value || typeof value !== "object") {
    if (typeof value === "string") return value.slice(0, /text|markdown|content|answer/iu.test(key) ? 12000 : 3000);
    return value;
  }
  return Object.fromEntries(Object.entries(value)
    .filter(([childKey]) => !/rawHtml|base64|buffer|bytes/iu.test(childKey))
    .map(([childKey, child]) => [childKey, compactSearchUnit(child, childKey, depth + 1)]));
}

function invalidError(message) {
  return Object.assign(new Error(message), {
    code: "US_ENRICHMENT_SEARCH_CHECKPOINT_INVALID",
    retryable: false
  });
}

module.exports = {
  CHECKPOINT_VERSION,
  DESIGN_VERSION,
  MAX_SEARCH_UNITS,
  MAX_SEARCH_UNIT_ATTEMPTS,
  createUsCompanyEnrichmentSearchCheckpointService
};
