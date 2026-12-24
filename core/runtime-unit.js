"use strict";

const RUNTIME_UNIT_KINDS = Object.freeze(["api", "worker"]);
const ENTRYPOINT_MODES = Object.freeze(["primary", "compatibility"]);

function defineRuntimeUnit(definition = {}) {
  const name = normalizeIdentifier(definition.name, "runtime unit name");
  const version = normalizeVersion(definition.version, name);
  const kind = String(definition.kind || "").trim();
  if (!RUNTIME_UNIT_KINDS.includes(kind)) {
    throw new Error(`Runtime unit "${name}" has unsupported kind "${kind || "(empty)"}"`);
  }
  const entrypoints = normalizeEntrypoints(definition.entrypoints, name);
  const jobTypes = normalizeIdentifiers(definition.jobTypes, `${name}.jobTypes`);
  const scheduledTasks = normalizeIdentifiers(definition.scheduledTasks, `${name}.scheduledTasks`);
  const capabilities = normalizeIdentifiers(definition.capabilities, `${name}.capabilities`);
  const requiredConfig = normalizeRequiredConfig(definition.requiredConfig, name);
  const conflictsWith = normalizeIdentifiers(definition.conflictsWith, `${name}.conflictsWith`);
  const healthChecks = normalizeHealthChecks(definition.healthChecks, name);
  const compatibilityExit = normalizeCompatibilityExit(definition.compatibilityExit, name);
  const contractVersion = normalizeVersion(definition.contractVersion, `${name} contract`);
  const capabilityVersion = normalizeVersion(definition.capabilityVersion, `${name} capability`);
  const resourceProfile = normalizeIdentifier(definition.resourceProfile, `${name}.resourceProfile`);
  const lifecycle = normalizeLifecycle(definition.lifecycle, name);
  if (kind === "api" && jobTypes.length) {
    throw new Error(`API runtime unit "${name}" cannot own background job types`);
  }
  return Object.freeze({
    name,
    version,
    kind,
    entrypoints: Object.freeze(entrypoints),
    jobTypes: Object.freeze(jobTypes),
    scheduledTasks: Object.freeze(scheduledTasks),
    capabilities: Object.freeze(capabilities),
    requiredConfig: Object.freeze(requiredConfig),
    conflictsWith: Object.freeze(conflictsWith),
    healthChecks: Object.freeze(healthChecks),
    compatibilityExit,
    contractVersion,
    capabilityVersion,
    resourceProfile,
    lifecycle
  });
}

function createRuntimeUnitCatalog({ units = [] } = {}) {
  if (!Array.isArray(units)) throw new Error("Runtime units must be an array");
  const byName = new Map();
  const jobOwners = new Map();
  const scheduleOwners = new Map();
  const entrypointOwners = new Map();
  for (const rawUnit of units) {
    const unit = defineRuntimeUnit(rawUnit);
    registerUnique(byName, unit.name, unit, "runtime unit");
    for (const jobType of unit.jobTypes) registerUnique(jobOwners, jobType, unit.name, "job type owner");
    for (const task of unit.scheduledTasks) registerUnique(scheduleOwners, task, unit.name, "scheduled task owner");
    for (const entrypoint of unit.entrypoints) {
      registerUnique(entrypointOwners, entrypoint.path, unit.name, "entrypoint owner");
    }
  }
  const list = Object.freeze([...byName.values()]);
  return Object.freeze({
    describe: () => list,
    get: (name) => byName.get(String(name || "").trim()) || null,
    ownerOfEntrypoint: (path) => entrypointOwners.get(String(path || "").trim()) || null,
    ownerOfJobType: (type) => jobOwners.get(String(type || "").trim()) || null,
    ownerOfScheduledTask: (task) => scheduleOwners.get(String(task || "").trim()) || null,
    requirementsFor: (name) => describeRequirements(byName.get(String(name || "").trim())),
    evaluateCompatibilityExit: (name, evidence) => evaluateCompatibilityExit(
      byName.get(String(name || "").trim()),
      evidence
    ),
    validateActivation: (options) => validateRuntimeActivation({ units: list, ...options })
  });
}

function evaluateCompatibilityExit(unit, evidence = {}) {
  if (!unit) {
    const eligible = false;
    return Object.freeze({ ok: eligible, eligible, failures: Object.freeze(["Unknown runtime unit"]) });
  }
  const failures = [];
  const activeOwners = normalizeEvidenceIdentifiers(evidence.activeOwners);
  if (activeOwners.length !== 1 || activeOwners[0] !== unit.name) {
    failures.push(`Runtime unit "${unit.name}" requires exactly one active target owner`);
  }
  if (String(evidence.observationWindow || "") !== unit.compatibilityExit.observationWindow) {
    failures.push(`Runtime unit "${unit.name}" has not completed its declared observation window`);
  }
  if (evidence.observationComplete !== true) {
    failures.push(`Runtime unit "${unit.name}" observation is incomplete`);
  }
  requireZero(failures, evidence.duplicateEffects, "duplicate effects");
  requireZero(failures, evidence.terminalRegressions, "terminal regressions");
  requireZero(failures, evidence.artifactLosses, "artifact losses");
  if (evidence.rollbackOwnerReady !== true) {
    failures.push(`Rollback owner "${unit.compatibilityExit.rollbackOwner}" is not ready`);
  }
  const passedHealthChecks = new Set(normalizeEvidenceIdentifiers(evidence.passedHealthChecks));
  for (const check of unit.healthChecks) {
    if (!passedHealthChecks.has(check.name)) failures.push(`Health check "${check.name}" has not passed`);
  }
  if (String(evidence.contractVersion || "") !== unit.contractVersion) {
    failures.push(`Runtime unit "${unit.name}" contract version is incompatible`);
  }
  if (String(evidence.capabilityVersion || "") !== unit.capabilityVersion) {
    failures.push(`Runtime unit "${unit.name}" capability version is incompatible`);
  }
  return Object.freeze({
    ok: failures.length === 0,
    eligible: failures.length === 0,
    unitName: unit.name,
    rollbackOwner: unit.compatibilityExit.rollbackOwner,
    compatibilityEntrypoints: Object.freeze(unit.entrypoints
      .filter((entrypoint) => entrypoint.mode === "compatibility")
      .map((entrypoint) => entrypoint.path)),
    failures: Object.freeze(failures)
  });
}

function requireZero(failures, value, label) {
  if (!Number.isInteger(value) || value !== 0) failures.push(`Runtime observation requires zero ${label}`);
}

function normalizeEvidenceIdentifiers(values) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))];
}

function validateRuntimeActivation({ units = [], activeUnits = [], activeOwners = [], configuredNames = [] } = {}) {
  const unitNames = new Set(activeUnits.map((value) => String(value || "").trim()).filter(Boolean));
  const owners = new Set(activeOwners.map((value) => String(value || "").trim()).filter(Boolean));
  const config = new Set(configuredNames.map((value) => String(value || "").trim()).filter(Boolean));
  const selected = units.filter((unit) => unitNames.has(unit.name));
  const failures = [];
  for (const name of unitNames) {
    if (!units.some((unit) => unit.name === name)) failures.push(`Unknown active runtime unit "${name}"`);
  }
  for (const unit of selected) {
    for (const conflict of unit.conflictsWith) {
      if (owners.has(conflict) || unitNames.has(conflict)) {
        failures.push(`Runtime unit "${unit.name}" conflicts with active owner "${conflict}"`);
      }
    }
    for (const required of unit.requiredConfig) {
      if (!config.has(required.name)) failures.push(`Runtime unit "${unit.name}" requires config ${required.name}`);
    }
  }
  return Object.freeze({ ok: failures.length === 0, failures: Object.freeze(failures) });
}

function describeRequirements(unit) {
  if (!unit) return null;
  return Object.freeze({
    name: unit.name,
    contractVersion: unit.contractVersion,
    capabilityVersion: unit.capabilityVersion,
    requiredConfig: unit.requiredConfig,
    healthChecks: unit.healthChecks,
    conflictsWith: unit.conflictsWith,
    compatibilityExit: unit.compatibilityExit
  });
}

function normalizeEntrypoints(values = [], unitName) {
  if (!Array.isArray(values) || !values.length) {
    throw new Error(`Runtime unit "${unitName}" requires at least one entrypoint`);
  }
  const paths = new Set();
  return values.map((value) => {
    const path = String(value?.path || "").trim();
    const mode = String(value?.mode || "primary").trim();
    if (!/^(?:[a-z0-9._-]+\/)*[a-z0-9._-]+$/.test(path)) {
      throw new Error(`Runtime unit "${unitName}" has invalid entrypoint path`);
    }
    if (!ENTRYPOINT_MODES.includes(mode)) {
      throw new Error(`Runtime unit "${unitName}" has invalid entrypoint mode "${mode}"`);
    }
    if (paths.has(path)) throw new Error(`Runtime unit "${unitName}" contains duplicate entrypoint "${path}"`);
    paths.add(path);
    return Object.freeze({ path, mode });
  });
}

function normalizeLifecycle(value = {}, unitName) {
  const required = ["health", "gracefulShutdown", "independentConcurrency"];
  for (const key of required) {
    if (value[key] !== true) throw new Error(`Runtime unit "${unitName}" must declare lifecycle.${key}=true`);
  }
  return Object.freeze(Object.fromEntries(required.map((key) => [key, true])));
}

function normalizeRequiredConfig(values = [], unitName) {
  if (!Array.isArray(values) || !values.length) throw new Error(`Runtime unit "${unitName}" requires requiredConfig`);
  const names = new Set();
  return values.map((value) => {
    const name = String(value?.name || "").trim();
    if (!/^[A-Z][A-Z0-9_]*$/.test(name)) throw new Error(`Runtime unit "${unitName}" has invalid required config name`);
    if (names.has(name)) throw new Error(`Runtime unit "${unitName}" contains duplicate required config ${name}`);
    names.add(name);
    if (typeof value.secret !== "boolean") throw new Error(`Runtime unit "${unitName}" config ${name} must declare secret`);
    return Object.freeze({ name, secret: value.secret });
  });
}

function normalizeHealthChecks(values = [], unitName) {
  if (!Array.isArray(values) || !values.length) throw new Error(`Runtime unit "${unitName}" requires healthChecks`);
  const names = new Set();
  return values.map((value) => {
    const name = normalizeIdentifier(value?.name, `${unitName}.healthChecks.name`);
    const owner = normalizeIdentifier(value?.owner, `${unitName}.healthChecks.owner`);
    const capability = normalizeIdentifier(value?.capability, `${unitName}.healthChecks.capability`);
    if (names.has(name)) throw new Error(`Runtime unit "${unitName}" contains duplicate health check ${name}`);
    names.add(name);
    return Object.freeze({ name, owner, capability });
  });
}

function normalizeCompatibilityExit(value = {}, unitName) {
  const condition = String(value.condition || "").trim();
  const observationWindow = String(value.observationWindow || "").trim();
  const rollbackOwner = normalizeIdentifier(value.rollbackOwner, `${unitName}.compatibilityExit.rollbackOwner`);
  if (!condition || !observationWindow) throw new Error(`Runtime unit "${unitName}" requires compatibilityExit condition and observationWindow`);
  return Object.freeze({ condition, observationWindow, rollbackOwner });
}

function normalizeIdentifiers(values = [], label) {
  if (!Array.isArray(values)) throw new Error(`${label} must be an array`);
  const normalized = values.map((value) => normalizeIdentifier(value, label));
  if (new Set(normalized).size !== normalized.length) throw new Error(`${label} contains duplicates`);
  return normalized;
}

function normalizeIdentifier(value, label) {
  const normalized = String(value || "").trim();
  if (!/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(normalized)) {
    throw new Error(`${label} must use a stable lowercase identifier`);
  }
  return normalized;
}

function normalizeVersion(value, unitName) {
  const normalized = String(value || "").trim();
  if (!/^\d+$/.test(normalized) || Number(normalized) < 1) {
    throw new Error(`Runtime unit "${unitName}" requires a positive version`);
  }
  return normalized;
}

function registerUnique(registry, key, value, label) {
  if (registry.has(key)) throw new Error(`${label} "${key}" is already owned by "${registry.get(key)}"`);
  registry.set(key, value);
}

module.exports = { createRuntimeUnitCatalog, defineRuntimeUnit, validateRuntimeActivation };
