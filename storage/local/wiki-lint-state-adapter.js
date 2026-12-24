"use strict";

const { pickLintState } = require("../../quality/wiki-lint-run-state-service.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");

function createLocalWikiLintStateAdapter({
  readState,
  writeState,
  readLintScanState = null,
  readLintApplyState = null,
  readLintConfig = null,
  writeLintConfig = null,
  writeLintState = null,
  writeEntryRecord: saveEntryTarget = null,
  writeSourceRecord: saveSourceTarget = null,
  commitLintRepairTargets = null,
  requireTargetedRunPersistence = false,
  appendAuditEvent = async () => {},
  actor = "wiki-lint-service"
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function readLocalWorkState(scope, detail = {}) {
    if (typeof readState !== "function") throw createFullStateFallbackDisabledError("read");
    const state = await readState();
    const workState = structuredClone({
      entries: Array.isArray(state?.entries) ? state.entries : [],
      sources: Array.isArray(state?.sources) ? state.sources : [],
      lintConfig: state?.lintConfig || {},
      ...pickLintState(state),
      ...(state?.lintScanPage ? { lintScanPage: state.lintScanPage } : {})
    });
    await audit.record("wiki.lint.local_work_state_read", {
      actor,
      scope,
      fields: Object.keys(workState).sort(),
      ...detail
    });
    return workState;
  }

  async function readApplyState(payload = {}) {
    return readLintApplyState
      ? readLintApplyState(payload)
      : readLocalWorkState("wiki.lint.apply.read", { findingId: payload.findingId || "" });
  }

  async function readFullApplyState() {
    return readLocalWorkState("wiki.lint.apply.full_read");
  }

  async function writeApplyState(state, options = {}) {
    return persistLocalApplyState(state, { ...options, operation: options.operation || "finding.apply" });
  }

  async function writeFullApplyState(state, options = {}) {
    if (typeof writeState !== "function") throw createFullStateFallbackDisabledError("write");
    return persistLocalApplyState(state, { ...options, operation: options.operation || "finding.apply" });
  }

  async function readConfigState() {
    return readLintConfig
      ? { lintConfig: await readLintConfig() }
      : readLocalWorkState("wiki.lint.config.read");
  }

  async function writeConfigState(state = {}) {
    return writeLintConfig
      ? writeLintConfig(state.lintConfig)
      : writeLocalLintProjection({ lintConfig: state.lintConfig || {} }, "config");
  }

  async function readRemediationPrepareState(payload = {}) {
    return readLintApplyState
      ? readLintApplyState(payload)
      : readLocalWorkState("wiki.lint.remediation.prepare.read", { findingId: payload.findingId || "" });
  }

  async function writeRemediationPrepareState(next = {}) {
    return writeLintState
      ? writeLintState(pickLintState(next))
      : writeLocalLintProjection(pickLintState(next), "remediation.prepare");
  }

  async function readRemediationApplyState(payload = {}) {
    return readLocalWorkState("wiki.lint.remediation.apply.read", { findingId: payload.findingId || "" });
  }

  async function writeRemediationApplyState(state = {}, options = {}) {
    return persistLocalApplyState(state, { ...options, operation: options.operation || "remediation.apply" });
  }

  async function readScanState(payload = {}) {
    return readLintScanState
      ? readLintScanState(payload)
      : readLocalWorkState("wiki.lint.scan.read", {
        force: payload.force === true,
        scanBatchSize: payload.scanBatchSize
      });
  }

  async function persistLintRunState(state, { entityChanged = false, changedTargets = [], merge = false, skipFileSnapshot = false } = {}) {
    if (!entityChanged && writeLintState) {
      return writeLintState(pickLintState(state), { merge, skipFileSnapshot });
    }
    if (entityChanged && typeof commitLintRepairTargets === "function") {
      return commitLintRepairTargets({
        state,
        changedTargets: dedupeChangedTargets(changedTargets),
        lintState: pickLintState(state),
        actor
      });
    }
    if (entityChanged && writeLintState && canWriteChangedTargets(changedTargets)) {
      await writeChangedTargets(state, changedTargets);
      return writeLintState(pickLintState(state), { merge, skipFileSnapshot });
    }
    if (requireTargetedRunPersistence) {
      throw new Error(describeMissingTargetedRunPersistence({ entityChanged, changedTargets }));
    }
    return commitLocalLintRepairTargets({ state, changedTargets });
  }

  function canPersistConsumedSourceTargets() {
    return typeof commitLintRepairTargets === "function"
      || typeof saveSourceTarget === "function"
      || typeof writeLintState !== "function";
  }

  function canWriteChangedTargets(changedTargets = []) {
    return (Array.isArray(changedTargets) ? changedTargets : []).every((target) => {
      if (target?.targetType === "entry") return typeof saveEntryTarget === "function";
      if (target?.targetType === "source") return typeof saveSourceTarget === "function";
      return false;
    });
  }

  async function writeChangedTargets(state = {}, changedTargets = []) {
    for (const target of dedupeChangedTargets(changedTargets)) {
      if (target.targetType === "entry") {
        const entry = (state.entries || []).find((item) => item?.id === target.targetId);
        if (entry) await saveEntryTarget(entry, target.expectedSourceVersions === undefined
          ? {}
          : { expectedSourceVersions: target.expectedSourceVersions });
      } else if (target.targetType === "source") {
        const source = (state.sources || []).find((item) => item?.id === target.targetId);
        if (source) await saveSourceTarget(source);
      }
    }
  }

  async function commitLocalLintRepairTargets({ state, changedTargets = [] } = {}) {
    if (typeof readState !== "function" || typeof writeState !== "function") {
      throw new Error(describeMissingTargetedRunPersistence({ entityChanged: true, changedTargets }));
    }
    const targets = dedupeChangedTargets(changedTargets);
    const latest = await readState();
    const next = {
      ...latest,
      ...pickLocalLintProjection(state)
    };
    for (const target of targets) {
      const collection = target.targetType === "entry"
        ? "entries"
        : (target.targetType === "source" ? "sources" : "");
      if (!collection) throw new Error(`Unsupported Wiki Lint local target type: ${target.targetType}`);
      next[collection] = replaceLocalTarget({
        latestItems: latest?.[collection],
        changedItems: state?.[collection],
        targetId: target.targetId,
        targetType: target.targetType
      });
    }
    await audit.record("wiki.lint.local_targeted_commit", {
      actor,
      targets
    });
    return writeState(next);
  }

  async function writeLocalLintProjection(projection, operation) {
    if (typeof readState !== "function" || typeof writeState !== "function") {
      throw new Error(`Wiki Lint local ${operation} projection writer is unavailable.`);
    }
    const latest = await readState();
    const next = { ...latest, ...projection };
    await audit.record("wiki.lint.local_projection_commit", {
      actor,
      operation,
      fields: Object.keys(projection).sort()
    });
    return writeState(next);
  }

  async function persistLocalApplyState(state, {
    entityChanged = false,
    targetType = "",
    targetId = "",
    operation = "apply"
  } = {}) {
    if (entityChanged) {
      return commitLocalLintRepairTargets({
        state,
        changedTargets: [{ targetType, targetId }]
      });
    }
    return writeLocalLintProjection(pickLintState(state), operation);
  }

  return {
    readApplyState,
    readFullApplyState,
    writeApplyState,
    writeFullApplyState,
    readConfigState,
    writeConfigState,
    readRemediationPrepareState,
    writeRemediationPrepareState,
    readRemediationApplyState,
    writeRemediationApplyState,
    readScanState,
    canPersistConsumedSourceTargets,
    persistLintRunState
  };
}

function createFullStateFallbackDisabledError(kind) {
  return Object.assign(
    new Error(`Wiki Lint full-state ${kind} fallback is disabled.`),
    { code: "WIKI_LINT_FULL_STATE_FALLBACK_DISABLED", retryable: false }
  );
}

function replaceLocalTarget({ latestItems, changedItems, targetId, targetType }) {
  const latest = Array.isArray(latestItems) ? latestItems : [];
  const changed = (Array.isArray(changedItems) ? changedItems : [])
    .find((item) => String(item?.id || "") === targetId);
  const index = latest.findIndex((item) => String(item?.id || "") === targetId);
  if (!changed || index < 0) {
    throw new Error(`Wiki Lint local ${targetType} target ${targetId} is unavailable; refusing stale snapshot write.`);
  }
  const next = latest.slice();
  next[index] = changed;
  return next;
}

function describeMissingTargetedRunPersistence({ entityChanged = false, changedTargets = [] } = {}) {
  if (!entityChanged) return "Wiki Lint targeted state writer is required; refusing full-state run write.";
  const targetTypes = Array.from(new Set((changedTargets || [])
    .map((target) => String(target?.targetType || "").trim())
    .filter(Boolean)));
  return `Wiki Lint targeted entity writers are required for ${targetTypes.join(", ") || "changed targets"}; refusing full-state run write.`;
}

function dedupeChangedTargets(changedTargets = []) {
  const targets = new Map();
  for (const target of Array.isArray(changedTargets) ? changedTargets : []) {
    const targetType = String(target?.targetType || "").trim();
    const targetId = String(target?.targetId || "").trim();
    if (!targetType || !targetId) continue;
    const key = `${targetType}:${targetId}`;
    if (!targets.has(key)) targets.set(key, { targetType, targetId });
    if (target.expectedSourceVersions !== undefined) {
      const saved = targets.get(key);
      saved.expectedSourceVersions = [
        ...(saved.expectedSourceVersions || []),
        ...target.expectedSourceVersions
      ];
    }
  }
  return Array.from(targets.values());
}

function pickLocalLintProjection(state = {}) {
  return {
    ...pickLintState(state),
    ...(Object.prototype.hasOwnProperty.call(state, "lintConfig")
      ? { lintConfig: state.lintConfig || {} }
      : {})
  };
}

module.exports = {
  createLocalWikiLintStateAdapter
};
