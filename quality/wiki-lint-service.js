const { confirmRemediationDispatchPersistence } = require("./wiki-lint-remediation-routing-service.js");
const { reviewFactAuditFinding } = require("./wiki-lint-fact-audit-review-command.js");
const { getRuntimeEnvValue } = require("../shared/runtime-config.js");
const { normalizeLintScanBatchSize, buildLintScanSummary } = require("./wiki-lint-scan-pagination.js");
const { maybeRunRemediation, shouldRunRemediation } = require("./wiki-lint-remediation-runner.js");
const { summarizeAppliedExecutions } = require("./wiki-lint-remediation-contract.js");
const { detectCompanyFieldGaps, hasStaleClaim } = require("./wiki-lint-entry-signals.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { flushFindings, normalizeCandidates } = require("./wiki-lint-finding-model.js");
const {
  updateLintHealth,
  recordLintRun,
  shouldAutoApply,
  getLintMode
} = require("./wiki-lint-run-state-service.js");
const { computeLintContentFingerprint } = require("./wiki-lint-fingerprint-service.js");
const { dirtySourceScore, hasUsableSourceBody, isSourceDumpCompanyIntro } = require("./wiki-lint-source-quality-service.js");
const {
  autoApplyDeterministicFindings,
  rebuildCompanyIntroFromSources,
  buildEntrySourceText,
  buildCompanyIntroRebuildText,
  classifyApplyError
} = require("./wiki-lint-apply-engine.js");
const { computeLintFindings, computeAiReviewFindings, markConsumedSources } = require("./wiki-lint-scan-service.js");
const { createWikiLintApplicationService } = require("./wiki-lint-application-service.js");
const { createLocalWikiLintStateAdapter } = require("../storage/local/wiki-lint-state-adapter.js");

function createWikiLintService({
  readState,
  writeState,
  readLintScanState = null,
  readLintApplyState = null,
  readLintApplyTarget = null,
  writeLintApplyTarget = null,
  readLintConfig = null,
  writeLintConfig = null,
  writeLintState = null,
  commitFactAuditFindingReview = null,
  writeEntryRecord = null,
  writeSourceRecord = null,
  requireTargetedRunPersistence = false,
  appendAuditEvent = async () => {},
  cleanPublicPageText = (text) => String(text || ""),
  citationEvidenceService = null,
  aiReviewService = null,
  remediationService = null,
  relationSnapshotService = null,
  relationCommandService = null,
  normalizer = null,
  buildCanonicalCompanyIntro = null,
  syncCompanyIntroSection = (_type, sections) => sections,
  wikiLintStateAdapter = null,
  id = defaultId,
  now = () => new Date().toISOString(),
  minParsedTextLength = 80,
  aiReviewLimit = Number(getRuntimeEnvValue("WIKI_LINT_AI_REVIEW_LIMIT") || 80)
}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const stateAdapter = wikiLintStateAdapter || createLocalWikiLintStateAdapter({
    readState,
    writeState,
    readLintScanState,
    readLintApplyState,
    readLintConfig,
    writeLintConfig,
    writeLintState,
    writeEntryRecord,
    writeSourceRecord,
    requireTargetedRunPersistence,
    appendAuditEvent
  });
  const application = createApplicationService({
    stateAdapter, readLintApplyState, readLintApplyTarget, writeLintApplyTarget, writeLintState,
    audit, remediationService, relationCommandService, cleanPublicPageText, citationEvidenceService,
    normalizer, buildCanonicalCompanyIntro, syncCompanyIntroSection, id, now, minParsedTextLength
  });

  async function runLint(payload = {}, executionContext = {}) {
    const state = await stateAdapter.readScanState(payload);
    return runLintInState(state, payload, { persist: true, executionContext });
  }

  async function runLintInState(state, payload = {}, options = {}) {
    applyPayloadLintConfigOverrides(state, payload);
    const relationSnapshot = await readRelationSnapshot({
      relationSnapshotService,
      audit,
      state,
      payload
    });
    const beforeFingerprint = computeLintContentFingerprint(state, {
      relationRevision: relationSnapshot.revision
    });
    const scanBatchSize = normalizeLintScanBatchSize(payload.scanBatchSize ?? getRuntimeEnvValue("WIKI_LINT_SCAN_BATCH_SIZE"));
    const scanSummary = buildLintScanSummary(state, scanBatchSize);
    if (payload.force !== true && state.lintHealth?.contentFingerprint === beforeFingerprint) {
      const consumedSourceIds = stateAdapter.canPersistConsumedSourceTargets?.()
        ? markConsumedSources(state, now)
        : [];
      const health = updateLintHealth(state, now);
      health.contentFingerprint = beforeFingerprint;
      const runSummary = recordLintRun(state, {
        id: id("lint_run"),
        actor: payload.actor || "wiki.lint",
        mode: getLintMode(state),
        status: "skipped",
        reason: "content-unchanged",
        startedAt: now(),
        finishedAt: now(),
        contentFingerprint: beforeFingerprint,
        health,
        flushed: { open: health.open, resolved: (state.lintFindings || []).filter((finding) => finding.status === "resolved").length },
        autoApplied: [],
        scan: scanSummary
      });
      const persisted = options.persist !== false ? await persistLintRunState(state, {
        entityChanged: consumedSourceIds.length > 0,
        changedTargets: consumedSourceIds.map((targetId) => ({ targetType: "source", targetId }))
      }) : null;
      await audit.record("wiki.lint.skip", {
        actor: payload.actor || "wiki.lint",
        reason: "content-unchanged",
        healthScore: health.score,
        runId: runSummary.id
      });
      if (options.persist !== false && shouldRunRemediation(state, payload) && remediationService?.resumeDeferred) confirmRemediationDispatchPersistence(persisted);
      const remediation = options.persist !== false && shouldRunRemediation(state, payload)
        ? await remediationService?.resumeDeferred?.(state.lintFindings || [], options.executionContext || {}) : undefined;
      return { remediation, ok: true, skipped: true, reason: "content-unchanged", findings: state.lintFindings || [], health, autoApplied: [], summary: runSummary.summary, run: runSummary };
    }
    const runStartedAt = now();
    const findings = computeLintFindings(state, {
      cleanPublicPageText,
      citationEvidenceService,
      normalizer,
      syncCompanyIntroSection,
      id,
      now,
      minParsedTextLength,
      scanBatchSize,
      ruleIds: payload.ruleIds,
      categories: payload.categories,
      relationSnapshot
    });
    if (payload.aiReview !== false) {
      findings.push(...await computeAiReviewFindings(state, {
        aiReviewService,
        id,
        now,
        categories: payload.categories, aiReviewLimit, auditRecord: audit.record, executionContext: options.executionContext
      }));
    }
    let flushed = flushFindings(state, findings, now);
    const autoApplied = shouldAutoApply(state, payload)
      ? autoApplyDeterministicFindings(state, { cleanPublicPageText, citationEvidenceService, normalizer, buildCanonicalCompanyIntro, syncCompanyIntroSection, minParsedTextLength, id, now })
      : [];
    if (autoApplied.length) {
      const refreshedFindings = computeLintFindings(state, {
        cleanPublicPageText,
        citationEvidenceService,
        normalizer,
        syncCompanyIntroSection,
        id,
        now,
        minParsedTextLength,
        scanBatchSize,
        ruleIds: payload.ruleIds,
        categories: payload.categories,
        relationSnapshot
      });
      if (payload.aiReview !== false) {
        refreshedFindings.push(...await computeAiReviewFindings(state, {
          aiReviewService,
          id,
          now,
          categories: payload.categories, aiReviewLimit, auditRecord: audit.record, executionContext: options.executionContext
        }));
      }
      flushed = flushFindings(state, refreshedFindings, now);
    }
    const remediation = await maybeRunRemediation(state, payload, {
      remediationService,
      executionContext: options.executionContext,
      actor: payload.actor || "wiki.lint"
    });
    const consumedSourceIds = stateAdapter.canPersistConsumedSourceTargets?.()
      ? markConsumedSources(state, now)
      : [];
    const health = updateLintHealth(state, now);
    health.contentFingerprint = computeLintContentFingerprint(state, {
      relationRevision: relationSnapshot.revision
    });
    const runSummary = recordLintRun(state, {
      id: id("lint_run"),
      actor: payload.actor || "wiki.lint",
      mode: getLintMode(state),
      status: "succeeded",
      startedAt: runStartedAt,
      finishedAt: now(),
      contentFingerprint: health.contentFingerprint,
      health,
      flushed,
      autoApplied,
      remediation: remediation.summary,
      findingsCreated: findings.length,
      scan: scanSummary
    });
    if (options.persist !== false) {
      const persisted = await persistLintRunState(state, {
        entityChanged: autoApplied.some((item) => item.status === "succeeded")
          || remediation.summary.autoApplied > 0
          || consumedSourceIds.length > 0,
        changedTargets: collectChangedTargets({ autoApplied, remediation, consumedSourceIds }),
        merge: Array.isArray(payload.entryIds) && payload.entryIds.length > 0,
        skipFileSnapshot: payload.skipFileSnapshot === true
      });
      if (remediation.deferred?.length) confirmRemediationDispatchPersistence(persisted);
      remediation.scheduled = await remediationService?.dispatchDeferred?.(remediation, options.executionContext || {}) || [];
    }
    const appliedRemediation = summarizeAppliedExecutions(remediation.executions || []);
    await audit.record("wiki.lint.run", {
      actor: payload.actor || "wiki.lint",
      open: flushed.open,
      resolved: flushed.resolved,
      notSeen: flushed.notSeen,
      total: state.lintFindings.length,
      healthScore: health.score,
      mode: getLintMode(state),
      autoApplied: autoApplied.length,
      autoApplySucceeded: runSummary.summary.autoApplySucceeded,
      autoApplyFailed: runSummary.summary.autoApplyFailed,
      remediation: runSummary.summary.remediation,
      appliedRemediation,
      contentFingerprint: health.contentFingerprint,
      runId: runSummary.id
    });
    return { ok: true, findings: state.lintFindings, health, autoApplied, remediation, summary: runSummary.summary, run: runSummary };
  }

  function applyPayloadLintConfigOverrides(state = {}, payload = {}) {
    const next = { ...(state.lintConfig || {}) };
    let changed = false;
    if (payload.mode === "trust-ai" || payload.mode === "review-first") {
      next.mode = payload.mode;
      changed = true;
    }
    if (payload.remediate === true) {
      next.remediationEnabled = true;
      changed = true;
    } else if (payload.remediate === false) {
      next.remediationEnabled = false;
      changed = true;
    }
    if (payload.remediationAutoApply === true) {
      next.remediationAutoApply = true;
      changed = true;
    } else if (payload.remediationAutoApply === false) {
      next.remediationAutoApply = false;
      changed = true;
    }
    if (changed) state.lintConfig = next;
  }

  async function persistLintRunState(state, options = {}) {
    return stateAdapter.persistLintRunState(state, options);
  }

  return { runLint, runLintInState, ...application,
    reviewFactAuditFinding: (payload, context = {}) => reviewFactAuditFinding(payload, {
      commit: commitFactAuditFindingReview, actor: context.actor, now
    })
  };
}

function createApplicationService({
  stateAdapter, readLintApplyState, readLintApplyTarget, writeLintApplyTarget, writeLintState,
  audit, remediationService, relationCommandService, cleanPublicPageText, citationEvidenceService,
  normalizer, buildCanonicalCompanyIntro, syncCompanyIntroSection, id, now, minParsedTextLength
}) {
  return createWikiLintApplicationService({
    readApplyState: stateAdapter.readApplyState,
    writeFullApplyState: stateAdapter.writeFullApplyState,
    usesTargetedApplyState: Boolean(readLintApplyState),
    readLintApplyTarget,
    writeLintApplyTarget,
    writeLintState,
    readConfigState: stateAdapter.readConfigState,
    writeConfigState: stateAdapter.writeConfigState,
    readRemediationPrepareState: stateAdapter.readRemediationPrepareState,
    writeRemediationPrepareState: stateAdapter.writeRemediationPrepareState,
    readRemediationApplyState: stateAdapter.readRemediationApplyState,
    writeRemediationApplyState: stateAdapter.writeRemediationApplyState,
    audit,
    remediationService,
    relationCommandService,
    cleanPublicPageText,
    citationEvidenceService,
    normalizer,
    buildCanonicalCompanyIntro,
    syncCompanyIntroSection,
    id,
    now,
    minParsedTextLength
  });
}

async function readRelationSnapshot({
  relationSnapshotService,
  audit,
  state,
  payload
}) {
  if (!relationSnapshotService?.readLintRelationSnapshot) {
    return { available: false, byEntryId: {}, revision: "" };
  }
  try {
    return await relationSnapshotService.readLintRelationSnapshot({
      entries: state.entries || [],
      actor: payload.actor || "wiki.lint"
    });
  } catch (error) {
    await audit.record("wiki.lint.relation_snapshot.skip", {
      actor: payload.actor || "wiki.lint",
      reason: error?.message || String(error)
    });
    return { available: false, byEntryId: {}, revision: "" };
  }
}

function collectChangedTargets({ autoApplied = [], remediation = {}, consumedSourceIds = [] } = {}) {
  const byKey = new Map();
  for (const execution of autoApplied || []) {
    if (execution?.status !== "succeeded") continue;
    for (const effect of execution.effects || []) {
      addChangedTarget(byKey, effect.targetType, effect.targetId);
    }
  }
  for (const execution of remediation.executions || []) {
    if (execution?.stage !== "applied" || execution?.status !== "succeeded") continue;
    addChangedTarget(byKey, "entry", execution.targetId);
    const target = byKey.get(`entry:${execution.targetId}`);
    if (target && execution.patch?.inputBinding) {
      target.expectedSourceVersions = [...(target.expectedSourceVersions || []), ...(execution.patch.inputBinding.sourceVersions || [])];
    }
  }
  for (const sourceId of consumedSourceIds) addChangedTarget(byKey, "source", sourceId);
  return Array.from(byKey.values());
}

function addChangedTarget(targets, targetType = "", targetId = "") {
  const type = String(targetType || "").trim();
  const id = String(targetId || "").trim();
  if (!type || !id) return;
  const key = `${type}:${id}`;
  if (!targets.has(key)) targets.set(key, { targetType: type, targetId: id });
}

function buildFindingResearchMaterial({ finding, entry }) {
  const sectionHint = {
    thin_company_intro: "公司介绍",
    thin_ceo_profile: "CEO",
    citation_missing: "引用证据",
    citation_unverified: "引用证据"
  }[finding?.category] || finding?.category || "补充资料";
  const currentText = [
    entry?.summary ? `摘要：${entry.summary}` : "",
    entry?.companyIntro ? `公司介绍：${entry.companyIntro}` : "",
    ...Object.entries(entry?.sections || {}).map(([name, value]) => `${name}：${value}`)
  ].filter(Boolean).join("\n\n");
  return {
    title: `${entry.title} ${sectionHint}补检索`,
    text: [
      `--- 来源分组：现有条目数据（第二优先级；用于判断缺口，不得覆盖更高可信来源）---`,
      currentText,
      `--- 需要补充的缺口 ---`,
      finding?.message || sectionHint
    ].join("\n\n"),
    companyName: entry.title,
    path: `lint-finding://${finding.id}`,
    originalPath: `lint-finding://${finding.id}`,
    version: `lint-research:${new Date().toISOString()}`,
    channel: "Wiki 清洗补检索",
    sourceType: "互联网检索资料"
  };
}

function defaultId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

module.exports = {
  createWikiLintService,
  computeLintFindings,
  flushFindings,
  updateLintHealth,
  autoApplyDeterministicFindings,
  buildFindingResearchMaterial,
  rebuildCompanyIntroFromSources,
  buildEntrySourceText,
  buildCompanyIntroRebuildText,
  isSourceDumpCompanyIntro,
  dirtySourceScore,
  hasUsableSourceBody,
  normalizeCandidates,
  computeLintContentFingerprint,
  detectCompanyFieldGaps,
  hasStaleClaim,
  classifyApplyError,
  recordLintRun
};
