"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const {
  buildPipelineInputRevision,
  createPipelineStageCheckpointService
} = require("../shared/pipeline-stage-checkpoint-service.js");
const {
  PROSPECTUS_WORKFLOW_PIPELINE_DEFINITION
} = require("./prospectus-workflow-pipeline-definition.js");

const NAMESPACE = "prospectusWorkflow";
const PROMPT_VERSION = "prospectus-analysis-stage-v1";
const STAGE_FIELDS = Object.freeze({
  "prospectus-submit": ["prospectus"],
  "prospectus-fetch": ["prospectus", "acquired", "prospectusSource"],
  "prospectus-parse": ["prospectus", "prospectusSource", "parsed"],
  "prospectus-analysis": [
    "prospectus", "analysisResult", "analysisReport", "quality", "factAudit",
    "contractAssembly", "repairAttemptCount", "repairSucceeded", "claimIsolation"
  ],
  "prospectus-quality": ["reviewDisposition", "qualityMetrics"],
  "prospectus-persist": ["prospectus", "sourceRecord", "draft", "pipelineItem"],
  "prospectus-publish": ["prospectus", "finalResult", "shouldStop"]
});

function createProspectusWorkflowCheckpointService({
  context,
  artifactStore,
  prospectusId,
  payload = {},
  modelRevision = "configured",
  now = () => new Date().toISOString()
} = {}) {
  if (typeof context?.checkpoint !== "function" || !artifactStore) return null;
  const definition = PROSPECTUS_WORKFLOW_PIPELINE_DEFINITION;
  const taskId = `${definition.name}:${String(prospectusId || "").trim()}`;
  const inputRevision = buildPipelineInputRevision({
    version: definition.inputRevisionVersion,
    prospectusId,
    payload: normalizeInput(payload)
  });
  const stageRevisions = buildStageRevisions({ payload, prospectusId, modelRevision });
  const checkpoint = createPipelineStageCheckpointService({
    context,
    namespace: NAMESPACE,
    taskId,
    inputRevision,
    modelRevision,
    designVersion: definition.designVersion,
    promptVersion: PROMPT_VERSION,
    stages: definition.checkpointStages,
    stageRevisions,
    budget: definition.budget,
    now
  });
  let restoreChainValid = true;

  async function begin() {
    if (checkpoint.current().completedStages?.includes(definition.terminalStage)) {
      return Result.ok({ checkpoint: checkpoint.current(), resumed: true });
    }
    const attempts = Number(checkpoint.current().retryCount || 0);
    if (attempts >= definition.budget.maxAttempts) {
      return Result.fail("招股书工作流已达到自动重试预算，现有产物已保留", {
        code: "retry_budget_exhausted",
        retryable: false,
        checkpoint: checkpoint.current()
      });
    }
    await checkpoint.save("pending", {}, { retryCount: attempts + 1 });
    return Result.ok({ checkpoint: checkpoint.current() });
  }

  async function restoreStage(stage, currentContext) {
    if (!restoreChainValid) return null;
    const reference = checkpoint.restore(stage);
    if (!reference) {
      restoreChainValid = false;
      return null;
    }
    try {
      const snapshot = await artifactStore.readArtifact(reference);
      if (!snapshot) {
        restoreChainValid = false;
        return null;
      }
      return { ...currentContext, ...snapshot, currentStep: stage };
    } catch {
      restoreChainValid = false;
      return null;
    }
  }

  async function saveStage(stage, workflowContext) {
    const reference = await artifactStore.writeArtifact({
      taskId,
      stage,
      value: selectStageSnapshot(stage, workflowContext)
    });
    await checkpoint.save(stage, reference);
    return reference;
  }

  async function saveFailure(error, stage) {
    return checkpoint.saveFailure(error, { nextStep: stage });
  }

  return { begin, current: checkpoint.current, restoreStage, saveFailure, saveStage, taskId };
}

function selectStageSnapshot(stage, context = {}) {
  return Object.fromEntries((STAGE_FIELDS[stage] || [])
    .filter((field) => context[field] !== undefined)
    .map((field) => [field, toJsonValue(context[field])]));
}

function normalizeInput(payload = {}) {
  const omitted = new Set(["analysisResume", "preservedData", "createdAt"]);
  return Object.fromEntries(Object.entries(payload)
    .filter(([key, value]) => (
      !omitted.has(key)
      && value !== undefined
      && value !== ""
      && typeof value !== "function"
    ))
    .map(([key, value]) => [key, Buffer.isBuffer(value) ? {
      bytes: value.length,
      sha256: createHash("sha256").update(value).digest("hex")
    } : toJsonValue(value)]));
}

function buildStageRevisions({ payload = {}, prospectusId = "", modelRevision = "configured" } = {}) {
  const revisions = {};
  let previous = "";
  const stageInputs = {
    "prospectus-submit": pick(payload, [
      "companyName", "companyEntryId", "documentVersion", "filingDate", "market"
    ], { prospectusId }),
    "prospectus-fetch": pick(payload, [
      "sourceType", "url", "stagedPath", "pdfRef", "filename", "dataBase64", "buffer"
    ]),
    "prospectus-parse": pick(payload, [
      "companyName", "market", "documentVersion", "filingDate", "analysisAsOf"
    ]),
    "prospectus-analysis": pick(payload, ["userFocus", "analysisAsOf"], { modelRevision }),
    "prospectus-quality": { policyVersion: "prospectus-quality-v1" },
    "prospectus-persist": { contractVersion: "prospectus-draft-v1" },
    "prospectus-publish": { contractVersion: "prospectus-publish-v1" }
  };
  for (const stage of PROSPECTUS_WORKFLOW_PIPELINE_DEFINITION.checkpointStages) {
    previous = buildPipelineInputRevision({
      previous,
      input: normalizeInput(stageInputs[stage]),
      version: "1",
      name: stage
    });
    revisions[stage] = previous;
  }
  return revisions;
}

function pick(value = {}, keys = [], base = {}) {
  return keys.reduce((result, key) => (
    value[key] === undefined ? result : { ...result, [key]: value[key] }
  ), { ...base });
}

function toJsonValue(value) {
  const serialized = JSON.stringify(value, (_key, item) => {
    if (item?.type === "Buffer" && Array.isArray(item.data)) {
      const buffer = Buffer.from(item.data);
      return {
        type: "BufferReference",
        bytes: buffer.length,
        sha256: createHash("sha256").update(buffer).digest("hex")
      };
    }
    return item;
  });
  return serialized === undefined ? null : JSON.parse(serialized);
}

module.exports = {
  NAMESPACE,
  buildStageRevisions,
  createProspectusWorkflowCheckpointService,
  selectStageSnapshot
};
