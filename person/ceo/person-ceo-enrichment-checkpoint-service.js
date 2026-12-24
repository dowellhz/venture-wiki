"use strict";

const { assertCheckpointPersisted } = require("../../shared/pipeline-checkpoint-contract.js");
const {
  createDurableSearchUnitCheckpointService
} = require("../../shared/durable-search-unit-checkpoint-service.js");

const CHECKPOINT_VERSION = 1;
const DESIGN_VERSION = "person-ceo-enrichment-v2";
const PROMPT_VERSION = "person-fact-cleaner-v1";
const MAX_SEARCH_UNITS = 96;
const MAX_SEARCH_UNIT_ATTEMPTS = 2;
const MAX_SEARCH_CHECKPOINT_BYTES = 512 * 1024;
function createPersonCeoEnrichmentCheckpointService({
  context = {},
  taskId = "",
  inputRevision = "",
  modelRevision = "",
  searchRuntimeRevision = "unconfigured",
  now = () => new Date().toISOString()
} = {}) {
  const restored = context.checkpointData?.personCeoEnrichment;
  let current = restoreCompatibleCheckpoint(restored, {
    taskId, inputRevision, modelRevision, searchRuntimeRevision, now
  });
  let persistenceQueue = Promise.resolve();
  const searchUnits = createDurableSearchUnitCheckpointService({
    readUnits: () => current.searchUnits || {},
    persistUnits: nextUnits => persist({ ...current, searchUnits: nextUnits, updatedAt: now() }),
    serialize: action => enqueuePersistence(action),
    compact: compactSearchUnit,
    maxUnits: MAX_SEARCH_UNITS,
    maxAttempts: MAX_SEARCH_UNIT_ATTEMPTS,
    maxBytes: MAX_SEARCH_CHECKPOINT_BYTES,
    errorCode: "PERSON_SEARCH_BUDGET_EXHAUSTED",
    invalidCode: "PERSON_SEARCH_CHECKPOINT_INVALID",
    limitCode: "PERSON_SEARCH_CHECKPOINT_LIMIT",
    label: "人物搜索",
    now
  });
  searchUnits.assertSize(current.searchUnits || {});

  function restoreArtifact(name, requiredStage) {
    if (!hasCompletedStage(current, requiredStage)) return null;
    return current.artifactsByStage?.[requiredStage]?.[name]
      ?? current.artifacts?.[name]
      ?? null;
  }

  async function save(stage, artifacts = {}, detail = {}) {
    return enqueuePersistence(async () => {
      const completedStages = stage === "failed"
        ? current.completedStages || []
        : uniqueValues([...(current.completedStages || []), stage]);
      const compactedArtifacts = compactArtifacts(artifacts);
      return persist({
        ...current,
        stage,
        completedStages,
        artifacts: {
          ...(current.artifacts || {}),
          ...compactedArtifacts
        },
        artifactsByStage: {
          ...(current.artifactsByStage || {}),
          ...(stage === "failed" ? {} : { [stage]: compactedArtifacts })
        },
        retryCount: Number(detail.retryCount ?? current.retryCount ?? 0),
        failureReason: String(detail.failureReason || ""),
        nextStep: String(detail.nextStep || nextStepFor(stage)),
        updatedAt: now()
      });
    });
  }

  function runSearchUnit(input, action, options = {}) {
    return searchUnits.run(input, action, options);
  }

  function enqueuePersistence(action) {
    const operation = persistenceQueue.then(action);
    persistenceQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  async function persist(next) {
    if (typeof context.checkpoint === "function") {
      const result = await context.checkpoint({ personCeoEnrichment: next });
      assertCheckpointPersisted(result);
    }
    current = next;
    context.checkpointData = { ...(context.checkpointData || {}), personCeoEnrichment: structuredClone(current) };
    return current;
  }

  return {
    current: () => current,
    restoreArtifact,
    runSearchUnit,
    save,
    saveFailure: (error, detail = {}) => save("failed", {}, {
      ...detail,
      failureReason: error?.message || String(error || "人物补全失败")
    })
  };
}

function createCheckpoint({ taskId, inputRevision, modelRevision, searchRuntimeRevision, now }) {
  const timestamp = now();
  return {
    version: CHECKPOINT_VERSION,
    designVersion: DESIGN_VERSION,
    promptVersion: PROMPT_VERSION,
    modelRevision: String(modelRevision || "unconfigured"),
    searchRuntimeRevision: String(searchRuntimeRevision || "unconfigured"),
    taskId: String(taskId || ""),
    inputRevision: String(inputRevision || ""),
    stage: "",
    completedStages: [],
    artifacts: {},
    artifactsByStage: {},
    searchUnits: {},
    budget: {
      maxSearchRounds: 2,
      maxQueries: 18,
      maxStoredPages: 24,
      maxStoredPageChars: 8000
    },
    retryCount: 0,
    failureReason: "",
    nextStep: "planned",
    createdAt: timestamp,
    updatedAt: timestamp
  };
}

function restoreCompatibleCheckpoint(value, metadata) {
  const fresh = createCheckpoint(metadata);
  if (!hasCompatibleIdentity(value, metadata)) return fresh;
  const searchCompatible = String(value.searchRuntimeRevision || "unconfigured")
    === String(metadata.searchRuntimeRevision || "unconfigured");
  const modelCompatible = String(value.modelRevision || "unconfigured")
    === String(metadata.modelRevision || "unconfigured")
    && value.promptVersion === PROMPT_VERSION;
  if (searchCompatible && modelCompatible) return value;
  const preserveSources = searchCompatible && hasCompletedStage(value, "sources_collected");
  const completedStages = preserveSources
    ? ["planned", "sources_collected"]
    : hasCompletedStage(value, "planned") ? ["planned"] : [];
  const artifacts = {};
  const artifactsByStage = {};
  if (completedStages.includes("planned")) {
    if (value.artifacts?.researchPlan) artifacts.researchPlan = value.artifacts.researchPlan;
    if (value.artifacts?.queryPlan) artifacts.queryPlan = value.artifacts.queryPlan;
    artifactsByStage.planned = value.artifactsByStage?.planned || {
      researchPlan: artifacts.researchPlan,
      queryPlan: artifacts.queryPlan
    };
  }
  if (preserveSources && value.artifacts?.publicInfo) {
    artifacts.publicInfo = value.artifacts.publicInfo;
    artifactsByStage.sources_collected = value.artifactsByStage?.sources_collected || {
      publicInfo: artifacts.publicInfo
    };
  }
  return {
    ...fresh,
    stage: preserveSources ? "sources_collected" : completedStages.at(-1) || "",
    completedStages,
    artifacts,
    artifactsByStage,
    searchUnits: searchCompatible ? structuredClone(value.searchUnits || {}) : {},
    createdAt: value.createdAt || fresh.createdAt,
    nextStep: preserveSources ? "facts_extracted" : completedStages.length ? "sources_collected" : "planned"
  };
}

function hasCompatibleIdentity(value, { taskId, inputRevision } = {}) {
  return value?.version === CHECKPOINT_VERSION
    && value?.designVersion === DESIGN_VERSION
    && String(value.taskId || "") === String(taskId || "")
    && String(value.inputRevision || "") === String(inputRevision || "");
}

function isCompatibleCheckpoint(value, { taskId, inputRevision, modelRevision = "", searchRuntimeRevision = "unconfigured" } = {}) {
  return hasCompatibleIdentity(value, { taskId, inputRevision })
    && value?.promptVersion === PROMPT_VERSION
    && String(value.modelRevision || "unconfigured") === String(modelRevision || "unconfigured")
    && String(value.searchRuntimeRevision || "unconfigured") === String(searchRuntimeRevision || "unconfigured")
    && String(value.taskId || "") === String(taskId || "")
    && String(value.inputRevision || "") === String(inputRevision || "");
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

function hasCompletedStage(checkpoint, stage) {
  if (!stage) return true;
  return (checkpoint?.completedStages || []).includes(stage);
}

function compactArtifacts(artifacts = {}) {
  const next = { ...artifacts };
  if (next.publicInfo) next.publicInfo = compactPublicInfo(next.publicInfo);
  return next;
}

function compactPublicInfo(value = {}) {
  const pages = compactPages(value.pages);
  const usableUrls = new Set(compactPages(value.usablePages).map((page) => page.url || page.title));
  return {
    ...value,
    pages,
    usablePages: pages.filter((page) => usableUrls.has(page.url || page.title)),
    rounds: Array.isArray(value.rounds) ? value.rounds.slice(0, 2) : []
  };
}

function compactPages(pages = []) {
  return (Array.isArray(pages) ? pages : []).slice(0, 24).map((page) => ({
    ...page,
    rawText: String(page?.rawText || "").slice(0, 8000),
    parsedText: String(page?.parsedText || "").slice(0, 8000),
    searchSummary: String(page?.searchSummary || "").slice(0, 2000)
  }));
}

function nextStepFor(stage) {
  return ({
    planned: "sources_collected",
    sources_collected: "facts_extracted",
    facts_extracted: "facts_cleaned",
    facts_cleaned: "completed",
    completed: "",
    failed: "retry"
  })[stage] || "planned";
}

function uniqueValues(values = []) {
  return Array.from(new Set(values.filter(Boolean)));
}

module.exports = {
  CHECKPOINT_VERSION,
  DESIGN_VERSION,
  PROMPT_VERSION,
  MAX_SEARCH_UNITS,
  MAX_SEARCH_UNIT_ATTEMPTS,
  createPersonCeoEnrichmentCheckpointService,
  hasCompletedStage,
  isCompatibleCheckpoint,
  restoreCompatibleCheckpoint
};
