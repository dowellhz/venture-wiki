"use strict";

function definePipelineDefinition(input = {}) {
  const name = identifier(input.name, "pipeline name");
  const owner = identifier(input.owner, "pipeline owner");
  const version = positiveInteger(input.version, "pipeline version");
  const stages = normalizeStages(input.stages);
  const checkpointStages = stages.filter((stage) => stage.checkpoint).map((stage) => stage.name);
  const externalEffectStages = stages.filter((stage) => stage.externalEffect).map((stage) => stage.name);
  return deepFreeze({
    name,
    owner,
    version,
    designVersion: requiredString(input.designVersion, "pipeline designVersion"),
    inputRevisionVersion: requiredString(input.inputRevisionVersion, "pipeline inputRevisionVersion"),
    stages,
    checkpointStages,
    externalEffectStages,
    budget: normalizeBudget(input.budget),
    terminalStage: normalizeTerminalStage(input.terminalStage, stages)
  });
}

function assertPipelineImplementation(definition, implementation = {}) {
  const implementedStageNames = normalizeNames(implementation.stages);
  const implementedStages = new Set(implementedStageNames);
  if (implementedStages.size !== implementedStageNames.length) {
    throw new Error("implementation stages must be unique");
  }
  const missing = definition.stages
    .map((stage) => stage.name)
    .filter((stage) => !implementedStages.has(stage));
  const unexpected = [...implementedStages]
    .filter((stage) => !definition.stages.some((definitionStage) => definitionStage.name === stage));
  if (missing.length || unexpected.length) {
    throw new Error([
      missing.length ? `missing stages: ${missing.join(", ")}` : "",
      unexpected.length ? `unexpected stages: ${unexpected.join(", ")}` : ""
    ].filter(Boolean).join("; "));
  }
  const expectedOrder = definition.stages.map((stage) => stage.name);
  if (expectedOrder.some((stage, index) => implementedStageNames[index] !== stage)) {
    throw new Error(`implementation stage order must be: ${expectedOrder.join(" -> ")}`);
  }
  for (const stage of definition.stages) {
    if (!stage.externalEffect) continue;
    if (!stage.idempotencyKey) {
      throw new Error(`external-effect stage "${stage.name}" must declare idempotencyKey`);
    }
    if (!stage.checkpoint) {
      throw new Error(`external-effect stage "${stage.name}" must be checkpointed`);
    }
  }
  return true;
}

function normalizeStages(values) {
  if (!Array.isArray(values) || !values.length) throw new Error("pipeline stages are required");
  const stages = values.map((value, index) => {
    const source = typeof value === "string" ? { name: value } : value || {};
    return {
      name: identifier(source.name, `pipeline stage ${index + 1}`),
      checkpoint: source.checkpoint !== false,
      externalEffect: Boolean(source.externalEffect),
      idempotencyKey: source.idempotencyKey ? requiredString(source.idempotencyKey, "stage idempotencyKey") : "",
      failurePolicy: normalizeFailurePolicy(source.failurePolicy),
      artifactKinds: normalizeNames(source.artifactKinds)
    };
  });
  const names = stages.map((stage) => stage.name);
  if (new Set(names).size !== names.length) throw new Error("pipeline stages must be unique");
  return stages;
}

function normalizeBudget(value = {}) {
  const normalized = {};
  for (const [key, item] of Object.entries(value || {})) {
    if (!/^(max|deadline|timeout)/.test(key)) {
      throw new Error(`pipeline budget key "${key}" must describe a maximum or deadline`);
    }
    const amount = Number(item);
    if (!Number.isFinite(amount) || amount < 0) throw new Error(`pipeline budget "${key}" must be non-negative`);
    normalized[key] = amount;
  }
  return normalized;
}

function normalizeTerminalStage(value, stages) {
  const terminalStage = identifier(value || stages.at(-1).name, "pipeline terminalStage");
  if (!stages.some((stage) => stage.name === terminalStage)) {
    throw new Error("pipeline terminalStage must reference a declared stage");
  }
  return terminalStage;
}

function normalizeFailurePolicy(value) {
  const policy = String(value || "stop-and-retain").trim();
  if (!["stop-and-retain", "degrade-and-continue", "retry-stage"].includes(policy)) {
    throw new Error(`unsupported pipeline failurePolicy "${policy}"`);
  }
  return policy;
}

function normalizeNames(values = []) {
  return (Array.isArray(values) ? values : []).map((value) => identifier(value, "pipeline value"));
}

function identifier(value, label) {
  const normalized = requiredString(value, label);
  if (!/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(normalized)) {
    throw new Error(`${label} must use a stable lowercase identifier`);
  }
  return normalized;
}

function positiveInteger(value, label) {
  const normalized = Number(value);
  if (!Number.isSafeInteger(normalized) || normalized < 1) throw new Error(`${label} must be a positive integer`);
  return normalized;
}

function requiredString(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new Error(`${label} is required`);
  return normalized;
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

module.exports = { assertPipelineImplementation, definePipelineDefinition };
