const { Result } = require("../shared/result.js");
const {
  validateApplicationCandidate
} = require("./wiki-lint-candidate-application-validation.js");
const { normalizeLintConfigUpdate } = require("./wiki-lint-config.js");
const { applyStoredRemediationPatch } = require("./wiki-lint-remediation-apply-service.js");
const { prepareStoredRemediationPatch } = require("./wiki-lint-remediation-prepare-service.js");
const { compileCandidateEffects, buildCandidatePreview } = require("./wiki-lint-finding-model.js");
const { pickLintState, updateLintHealth, defaultAutoApplyKinds } = require("./wiki-lint-run-state-service.js");
const {
  applyCandidate,
  pickApplyCandidate,
  canApplyTargetLocally,
  buildExecution,
  classifyApplyError
} = require("./wiki-lint-apply-engine.js");
const {
  RELATION_LINT_COMMAND_KINDS
} = require("../content-relation/relation-lint-command-service.js");

function createWikiLintApplicationService({
  readApplyState,
  writeFullApplyState,
  usesTargetedApplyState = false,
  readLintApplyTarget = null,
  writeLintApplyTarget = null,
  writeLintState = null,
  readConfigState,
  writeConfigState,
  readRemediationPrepareState,
  writeRemediationPrepareState,
  readRemediationApplyState,
  writeRemediationApplyState,
  audit,
  remediationService = null,
  relationCommandService = null,
  cleanPublicPageText,
  citationEvidenceService = null,
  normalizer = null,
  buildCanonicalCompanyIntro = null,
  syncCompanyIntroSection,
  id,
  now,
  minParsedTextLength
}) {
  async function applyFinding(payload = {}) {
    const findingId = String(payload.findingId || "").trim();
    const previewOnly = payload.previewOnly === true;
    const state = await readApplyState(payload);
    const finding = (state.lintFindings || []).find((item) => item.id === findingId);
    if (!finding) return Result.fail("Finding not found", { state });
    if (finding.status === "resolved") return { ok: true, skipped: true, reason: "already-resolved", state };
    const candidate = pickApplyCandidate(finding, payload.candidateId);
    if (!candidate) return Result.fail("No applicable candidate", { state });
    const invalidCandidate = await validateApplicationCandidate({ candidate, findingId, payload, state, audit });
    if (invalidCandidate) return invalidCandidate;
    if (previewOnly) return { ok: true, preview: buildCandidatePreview(finding, candidate), state };
    if (RELATION_LINT_COMMAND_KINDS.has(candidate.kind)) {
      return applyRelationCommand({ state, finding, candidate, payload });
    }
    if (canApplyTargetLocally(finding, candidate) && readLintApplyTarget && writeLintApplyTarget && writeLintState) {
      return applyFindingWithTargetState({ state, finding, candidate, payload });
    }
    if (usesTargetedApplyState) {
      return rejectCandidateWithoutTargetedHandler({
        state, finding, candidate, payload, writeLintState, audit, id, now
      });
    }
    return applyFindingWithFullState({ state, findingId, payload });
  }
  async function applyRelationCommand({ state, finding, candidate, payload = {} }) {
    if (!relationCommandService?.executeLintRelationCommand) {
      return Result.fail("Relation command service is not configured", { state });
    }
    const execution = buildExecution({
      finding,
      candidate,
      id: id("lint_exec"),
      startedAt: now(),
      actor: payload.actor || "wiki.lint",
      mode: "command"
    });
    execution.effects = compileCandidateEffects(finding, candidate);
    try {
      const relationIds = (finding.detail?.relations || [])
        .map((item) => String(item.relationId || "").trim())
        .filter(Boolean);
      const result = await relationCommandService.executeLintRelationCommand({
        entryId: finding.targetId,
        kind: candidate.kind,
        relationIds,
        actor: payload.actor || "wiki.lint"
      });
      if (result?.ok === false) throw new Error(result.error || "Relation command failed");
      execution.status = "succeeded";
      execution.finishedAt = now();
      execution.result = {
        retracted: Number(result.retracted || 0),
        tasks: Array.isArray(result.tasks) ? result.tasks.map((item) => item?.id).filter(Boolean) : []
      };
      finding.detail = {
        ...(finding.detail || {}),
        commandQueuedAt: execution.finishedAt,
        commandExecutionId: execution.id
      };
      finding.updatedAt = execution.finishedAt;
      state.lintExecutions = [execution, ...(state.lintExecutions || [])].slice(0, 500);
      await persistLintCommandState(state, { writeLintState, writeFullApplyState });
      await audit.record("wiki.lint.relation_command", {
        actor: payload.actor || "wiki.lint",
        findingId: finding.id,
        candidateKind: candidate.kind,
        entryId: finding.targetId,
        retracted: execution.result.retracted,
        taskIds: execution.result.tasks
      });
      return { ok: true, queued: true, state, execution, result };
    } catch (error) {
      execution.error = error?.message || String(error);
      execution.errorType = classifyApplyError(error, { finding, candidate });
      execution.finishedAt = now();
      finding.detail = {
        ...(finding.detail || {}),
        lastError: execution.error,
        lastErrorType: execution.errorType,
        lastFailedAt: execution.finishedAt
      };
      state.lintExecutions = [execution, ...(state.lintExecutions || [])].slice(0, 500);
      await persistLintCommandState(state, { writeLintState, writeFullApplyState });
      await audit.record("wiki.lint.relation_command.failure", {
        actor: payload.actor || "wiki.lint",
        findingId: finding.id,
        candidateKind: candidate.kind,
        reason: execution.error
      });
      return Result.fail(execution.error, { state, execution });
    }
  }

  async function applyFindingWithFullState({ state, findingId, payload = {} }) {
    const finding = (state.lintFindings || []).find((item) => item.id === findingId);
    if (!finding) return Result.fail("Finding not found", { state });
    if (finding.status === "resolved") return { ok: true, skipped: true, reason: "already-resolved", state };
    const candidate = pickApplyCandidate(finding, payload.candidateId);
    if (!candidate) return Result.fail("No applicable candidate", { state });
    const execution = buildExecution({ finding, candidate, id: id("lint_exec"), startedAt: now(), actor: payload.actor || "wiki.lint", mode: "manual" });
    execution.effects = compileCandidateEffects(finding, candidate);
    try {
      const result = applyCandidate(state, finding, candidate, { cleanPublicPageText, citationEvidenceService, normalizer, buildCanonicalCompanyIntro, syncCompanyIntroSection, minParsedTextLength });
      execution.status = result.changed ? "succeeded" : "skipped";
      execution.bytesWritten = result.bytesWritten || 0;
      finding.status = result.changed ? "resolved" : finding.status;
      finding.resolvedAt = result.changed ? now() : finding.resolvedAt || "";
      finding.updatedAt = now();
      execution.finishedAt = now();
      state.lintExecutions = [execution, ...(state.lintExecutions || [])].slice(0, 500);
      updateLintHealth(state, now);
      await writeFullApplyState(state, {
        entityChanged: result.changed === true,
        targetType: finding.targetType,
        targetId: finding.targetId,
        operation: "finding.apply"
      });
      await audit.record("wiki.lint.apply", {
        actor: payload.actor || "wiki.lint",
        findingId,
        category: finding.category,
        candidateId: candidate.id,
        status: execution.status
      });
      return { ok: true, state, execution };
    } catch (error) {
      execution.error = error.message || String(error);
      execution.errorType = classifyApplyError(error, { finding, candidate });
      execution.finishedAt = now();
      finding.detail = { ...(finding.detail || {}), lastError: execution.error, lastErrorType: execution.errorType, lastFailedAt: execution.finishedAt };
      state.lintExecutions = [execution, ...(state.lintExecutions || [])].slice(0, 500);
      updateLintHealth(state, now);
      await writeFullApplyState(state);
      await audit.record("wiki.lint.apply.failure", {
        actor: payload.actor || "wiki.lint",
        findingId,
        category: finding.category,
        reason: execution.error
      });
      return Result.fail(execution.error, { state, execution });
    }
  }

  async function applyFindingWithTargetState({ state, finding, candidate, payload = {} }) {
    const execution = buildExecution({ finding, candidate, id: id("lint_exec"), startedAt: now(), actor: payload.actor || "wiki.lint", mode: "manual" });
    execution.effects = compileCandidateEffects(finding, candidate);
    const originalFinding = structuredClone(finding);
    let writeAttempted = false;
    try {
      const targetState = structuredClone(await readLintApplyTarget({ finding, candidate, payload }));
      const result = applyCandidate(targetState, finding, candidate, { cleanPublicPageText, citationEvidenceService, normalizer, buildCanonicalCompanyIntro, syncCompanyIntroSection, minParsedTextLength, now });
      execution.status = result.changed ? "succeeded" : "skipped";
      execution.bytesWritten = result.bytesWritten || 0;
      finding.status = result.changed ? "resolved" : finding.status;
      finding.resolvedAt = result.changed ? now() : finding.resolvedAt || "";
      finding.updatedAt = now();
      execution.finishedAt = now();
      state.lintExecutions = [execution, ...(state.lintExecutions || []).filter(item => item.id !== execution.id)].slice(0, 500);
      updateLintHealth(state, now);
      const lintState = pickLintState(state);
      if (result.changed) {
        writeAttempted = true;
        const targetWrite = await writeLintApplyTarget({ finding, candidate, state: targetState, lintState, payload });
        if (targetWrite?.ok !== true) throw Object.assign(new Error(targetWrite?.error || "Lint target write not confirmed"), { code: targetWrite?.code || "LINT_TARGET_WRITE_UNCERTAIN" });
        if (!targetWrite.lintStateCommitted) await writeLintState(lintState);
      } else {
        await writeLintState(lintState);
      }
      await audit.record("wiki.lint.apply", {
        actor: payload.actor || "wiki.lint",
        findingId: finding.id,
        category: finding.category,
        candidateId: candidate.id,
        status: execution.status
      });
      return { ok: true, state, execution };
    } catch (error) {
      for (const key of Object.keys(finding)) if (!Object.hasOwn(originalFinding, key)) delete finding[key];
      Object.assign(finding, originalFinding);
      execution.status = "failed";
      execution.bytesWritten = 0;
      execution.error = error.message || String(error);
      execution.errorType = classifyApplyError(error, { finding, candidate });
      execution.finishedAt = now();
      finding.detail = { ...(finding.detail || {}), lastError: execution.error, lastErrorType: execution.errorType, lastFailedAt: execution.finishedAt };
      state.lintExecutions = [execution, ...(state.lintExecutions || []).filter(item => item.id !== execution.id)].slice(0, 500);
      updateLintHealth(state, now);
      if (!writeAttempted) await writeLintState(pickLintState(state));
      await audit.record("wiki.lint.apply.failure", {
        actor: payload.actor || "wiki.lint",
        findingId: finding.id,
        category: finding.category,
        reason: execution.error
      });
      return Result.fail(execution.error, { code: error.code, state, execution });
    }
  }

  async function updateConfig(payload = {}) {
    const state = await readConfigState();
    state.lintConfig = normalizeLintConfigUpdate(state.lintConfig, payload, defaultAutoApplyKinds);
    await writeConfigState(state);
    await audit.record("wiki.lint.config", {
      actor: payload.actor || "wiki.lint",
      mode: state.lintConfig.mode,
      autoApplyKinds: state.lintConfig.autoApplyKinds,
      remediationEnabled: state.lintConfig.remediationEnabled,
      remediationAutoApply: state.lintConfig.remediationAutoApply
    });
    return { ok: true, state, lintConfig: state.lintConfig };
  }
  const prepareRemediationPatch = createRemediationPatchPreparer({
    readRemediationPrepareState, readLintApplyTarget, writeRemediationPrepareState,
    remediationService, auditRecord: audit.record, now
  });

  return {
    applyFinding,
    prepareRemediationPatch,
    applyRemediationPatch: (payload) => applyStoredRemediationPatch({ payload, read: readLintApplyTarget ? readRemediationPrepareState : readRemediationApplyState, write: writeRemediationApplyState, readTarget: readLintApplyTarget, writeTarget: writeLintApplyTarget, auditRecord: audit.record, id, now }),
    updateConfig,
    invalidateCache: async (targetId = "") => ({ ok: true, skipped: true, targetId: String(targetId || "") })
  };
}

function createRemediationPatchPreparer(deps) {
  return (payload = {}, executionContext = {}) => prepareStoredRemediationPatch({
    payload,
    executionContext,
    read: deps.readRemediationPrepareState,
    readTarget: deps.readLintApplyTarget,
    write: deps.writeRemediationPrepareState,
    remediationService: deps.remediationService,
    auditRecord: deps.auditRecord,
    now: deps.now
  });
}

async function persistLintCommandState(state, { writeLintState, writeFullApplyState }) {
  if (writeLintState) {
    await writeLintState(pickLintState(state));
    return;
  }
  await writeFullApplyState(state);
}

async function rejectCandidateWithoutTargetedHandler({
  state,
  finding,
  candidate,
  payload = {},
  writeLintState,
  audit,
  id,
  now
}) {
  const execution = buildExecution({
    finding,
    candidate,
    id: id("lint_exec"),
    startedAt: now(),
    actor: payload.actor || "wiki.lint",
    mode: "manual"
  });
  const handler = String(candidate?.kind || "").trim() === "web_research" ? "research dispatch" : "a targeted handler";
  execution.effects = compileCandidateEffects(finding, candidate);
  execution.status = "failed";
  execution.error = `Candidate ${candidate?.kind || "(unknown)"} requires ${handler}.`;
  execution.errorType = "unsupported-candidate";
  execution.finishedAt = now();
  finding.detail = {
    ...(finding.detail || {}),
    lastError: execution.error,
    lastErrorType: execution.errorType,
    lastFailedAt: execution.finishedAt
  };
  finding.updatedAt = execution.finishedAt;
  state.lintExecutions = [execution, ...(state.lintExecutions || []).filter(item => item.id !== execution.id)].slice(0, 500);
  updateLintHealth(state, now);
  await writeLintState(pickLintState(state));
  await audit.record("wiki.lint.apply.failure", {
    actor: payload.actor || "wiki.lint",
    findingId: finding.id,
    category: finding.category,
    reason: execution.error
  });
  return Result.fail(execution.error, {
    code: "LINT_CANDIDATE_HANDLER_REQUIRED",
    state,
    execution
  });
}

module.exports = {
  createWikiLintApplicationService
};
