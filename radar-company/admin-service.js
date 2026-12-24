const { createManualEvidenceRecoveryReviewService } = require("./manual-evidence-recovery-review-service.js");
const { createFinancingHistoricalRecoveryAdminService } = require("./financing-historical-recovery-admin-service.js");
const { buildFinancingRadarStatusMetrics: buildMetrics } = require("./financing-radar-status-metrics.js");
const { inspectFinancingIngestAttemptBudget } = require("./financing-ingest-attempt-budget.js");
const { createRadarStateUpdater } = require("./financing-radar-admin-state-updater.js");
const { createFinancingRecoveryAdminService } = require("./financing-recovery-admin-service.js");
const { createFinancingNotificationReconciliationService } = require("./financing-notification-reconciliation-service.js");
const { createFinancingRadarAdminActionRouter } = require("./financing-radar-admin-action-router.js");
const { createManualEvidenceSourceRetryAdminService } = require("./manual-evidence-source-retry-admin-service.js");
const { Result } = require("../shared/result.js");
const path = require("node:path");
const { findRadarCompanyEntry } = require("./state.js");
const { inspectAutoIngestAdmission } = require("./auto-ingest-admission.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { createRadarJobDisplayService } = require("./radar-job-display-service.js");
const { createLocalFinancingRadarAdminStateReader } = require("../storage/local/financing-radar-admin-state-reader.js");
const { createManualEvidenceUrlAction } = require("./manual-evidence-url-action.js");
const { createManualEvidenceUrlService } = require("./manual-evidence-url-service.js");
const { createManualEvidenceAiEvaluator } = require("./manual-evidence-ai-evaluator.js");
const { createRadarStatusGetter } = require("./admin-status-service.js");
const { createRadarLateArtifactAdminService } = require("./radar-late-artifact-admin-service.js");
const { restoreRadarCandidateSuppression } = require("./auto-ingest-suppression.js");
const { annotateFinancingAutoIngestQueue } = require("./financing-auto-ingest-queue-view.js");
const { resetStuckFinancingCandidate } = require("./financing-candidate-reset-service.js");
const { createFinancingRadarScanJobService } = require("./financing-radar-scan-job-service.js");
const {
  RADAR_WORKFLOW_EVENTS,
  radarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");

function createFinancingRadarAdminService({
  rootDir = process.cwd(),
  readState,
  postgresWikiStore = null,
  allowLocalStateFallback = !postgresWikiStore?.isEnabled?.(),
  getEditableRuntimeConfig,
  getModelConfig,
  getRuntimeCrawlerConfig,
  updateRuntimeEnvConfig,
  appendAuditEvent = async () => {},
  crawlerService = null,
  manualEvidenceEvaluator = null,
  manualEvidenceWorkService = null,
  manualEvidenceSourceStore = undefined,
  sourceSnapshotMaxBytes = undefined,
  scanJobService = createFinancingRadarScanJobService({ jobStore: postgresWikiStore }),
  localAdminStateReader = allowLocalStateFallback && readState
    ? createLocalFinancingRadarAdminStateReader({ readState, appendAuditEvent })
    : null
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const updateRadarState = createRadarStateUpdater({ postgresWikiStore });
  const jobDisplayService = createRadarJobDisplayService({ jobStore: postgresWikiStore });
  const getProcesses = () => [];
  const getStatus = createRadarStatusGetter({
    audit,
    annotateAutoIngestBlocks,
    annotateAutoIngestQueue: annotateFinancingAutoIngestQueue,
    buildMetrics,
    getEditableRuntimeConfig,
    getProcesses,
    getRuntimeCrawlerConfig,
    getSchedule,
    jobDisplayService,
    postgresWikiStore,
    readStatusState
  });
  const manualEvidence = createManualEvidenceAdminActions({
    appendAuditEvent, audit, crawlerService, getEditableRuntimeConfig, getModelConfig,
    getRuntimeCrawlerConfig, getStatus, manualEvidenceEvaluator, manualEvidenceSourceStore,
    manualEvidenceWorkService, postgresWikiStore, rootDir, sourceSnapshotMaxBytes
  });
  const historicalRecovery = createFinancingHistoricalRecoveryAdminService({ updateRadarState,
    getConfig: () => getEditableRuntimeConfig?.(getRuntimeCrawlerConfig?.())?.financingRadar || {} });
  const recoveryAdmin = createFinancingRecoveryAdminService({ store: postgresWikiStore, audit, getStatus });
  const notificationReconciliation = createFinancingNotificationReconciliationService({
    store: postgresWikiStore, audit, getStatus
  });
  const sourceRetryAdmin = createManualEvidenceSourceRetryAdminService({ store: postgresWikiStore, audit });
  const lateArtifacts = createRadarLateArtifactAdminService({ store: postgresWikiStore });
  const runAction = createFinancingRadarAdminActionRouter({
    clearFailedCandidates, evidenceRecoveryReview: manualEvidence.evidenceRecoveryReview,
    historicalRecovery, notificationReconciliation, postgresWikiStore, recoveryAdmin, sourceRetryAdmin,
    reevaluateEvidence: manualEvidence.reevaluateEvidence,
    requeueFailedCandidates, resetStuckCandidates, restoreDeletedCandidate, runManualScan,
    startScan, stopScan, submitEvidenceUrls: manualEvidence.submitEvidenceUrls
  });

  async function saveConfig(payload = {}) {
    const result = await updateRuntimeEnvConfig({ actor: payload.actor || "融资雷达管理", financingRadar: payload.financingRadar || payload });
    await audit.record("financing.radar.config.update", {
      actor: payload.actor || "融资雷达管理",
      updatedKeys: result.updatedKeys || []
    });
    return { ok: true, ...result, ...(await getStatus()) };
  }

  async function readStatusState(options = {}) {
    if (postgresWikiStore?.isEnabled?.() !== false && postgresWikiStore?.readFinancingRadarStatusState) return postgresWikiStore.readFinancingRadarStatusState(options);
    if (postgresWikiStore?.isEnabled?.()) throw Object.assign(new Error("Postgres 雷达缺少权威状态查询接口"), { code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE" });
    await audit.record("state.full_state_read_fallback", {
      actor: "financing-radar-admin-service",
      scope: "financing.radar.status",
      reason: "local financing radar compatibility mode",
      candidateLimit: options.candidateLimit,
      runLimit: options.runLimit
    });
    return requireLocalAdminStateReader(localAdminStateReader).readStatusState(options);
  }

  async function stopScan(payload = {}) {
    const result = await updateRuntimeEnvConfig({
      actor: payload.actor || "融资雷达管理",
      financingRadar: { enabled: "0" }
    });
    await audit.record("financing.radar.stop", { actor: payload.actor || "融资雷达管理", updatedKeys: result.updatedKeys || [] });
    return { ok: true, action: "stop", message: "已停止计划扫描；如果当前已有扫描在运行，会在当前步骤结束后退出。", ...(await getStatus()) };
  }

  async function startScan(payload = {}) {
    const result = await updateRuntimeEnvConfig({
      actor: payload.actor || "融资雷达管理",
      financingRadar: { enabled: "1" }
    });
    await audit.record("financing.radar.start", { actor: payload.actor || "融资雷达管理", updatedKeys: result.updatedKeys || [] });
    return { ok: true, action: "start", message: "已启用计划扫描。", ...(await getStatus()) };
  }

  async function runManualScan(payload = {}) {
    const queued = await scanJobService.enqueue(payload);
    if (!queued.ok) return queued;
    await audit.record("financing.radar.manual_scan", {
      actor: payload.actor || "融资雷达管理",
      jobId: queued.jobId,
      duplicate: queued.duplicate === true
    });
    return {
      ok: true,
      action: "scan",
      jobId: queued.jobId,
      duplicate: queued.duplicate === true,
      message: queued.duplicate ? "扫描任务已在队列或运行中。" : "扫描任务已持久化，等待 worker 执行。",
      ...(await getStatus())
    };
  }

  async function requeueFailedCandidates(action, payload = {}) {
    const targetId = String(payload.candidateId || "").trim();
    const config = getEditableRuntimeConfig?.(getRuntimeCrawlerConfig?.())?.financingRadar || {};
    const update = await updateRadarState("financing.radar.retry", (state) => {
      let changed = 0;
      const budgetBlocked = [];
      const candidates = (state.financingRadar?.candidates || []).map((item) => {
        const isTarget = action === "retry-candidate"
          ? item.id === targetId && item.autoIngestStatus === "failed"
          : item.autoIngestStatus === "failed";
        if (!isTarget) return item;
        const budget = inspectFinancingIngestAttemptBudget(item, config);
        if (!budget.ok) {
          budgetBlocked.push({ candidateId: item.id || item.storageKey || "", code: budget.code, reason: budget.error });
          return item;
        }
        changed += 1;
        return {
          ...item,
          autoIngestStatus: "",
          autoIngestDisposition: "",
          autoIngestFailureCategory: "",
          autoIngestAt: "",
          autoIngestEntryId: item.autoIngestEntryId || "",
          autoIngestError: "",
          autoIngestNextRetryAt: "",
          feishuNotifyResult: item.feishuNotifyResult || null,
          ...radarCandidateWorkflowPatch(item, RADAR_WORKFLOW_EVENTS.REOPEN)
        };
      });
      if (!changed) return { skipWrite: true, changed, budgetBlocked };
      return { changed, budgetBlocked, state: withRadarCandidates(state, candidates) };
    }, { actor: payload.actor || "融资雷达管理" });
    if (update.ok === false) return update;
    const changed = update.result?.changed || 0;
    const budgetBlocked = update.result?.budgetBlocked || [];
    if (!changed && budgetBlocked.length) return Result.fail(budgetBlocked[0].reason, {
      code: budgetBlocked[0].code, budgetBlocked
    });
    await audit.record("financing.radar.retry", {
      actor: payload.actor || "融资雷达管理",
      action,
      candidateId: targetId,
      changed,
      budgetBlocked
    });
    return {
      ok: true,
      action,
      budgetBlocked,
      message: changed ? `已将 ${changed} 条失败候选重新排队，保留历史尝试次数。${budgetBlocked.length ? `另有 ${budgetBlocked.length} 条预算不足，保留原状态及产物。` : ""}` : "没有可重新排队的失败候选。",
      ...(await getStatus())
    };
  }

  async function restoreDeletedCandidate(payload = {}) {
    const candidateId = String(payload.candidateId || "").trim();
    const update = await updateRadarState("financing.radar.restore_deleted_candidate", (state) => {
      const restored = restoreRadarCandidateSuppression(state.financingRadar || {}, candidateId);
      if (!restored.changed) return { skipWrite: true, changed: 0 };
      return {
        changed: 1,
        state: { ...state, financingRadar: restored.financingRadar }
      };
    }, { actor: payload.actor || "融资雷达管理" });
    if (update.ok === false) return update;
    const changed = update.result?.changed || 0;
    await audit.record("financing.radar.restore_deleted_candidate", {
      actor: payload.actor || "融资雷达管理",
      candidateId,
      changed
    });
    return {
      ok: true,
      action: "restore-deleted-candidate",
      message: changed ? "已解除删除保护，候选可重新进入自动入库。" : "候选不存在或未处于删除保护状态。",
      ...(await getStatus())
    };
  }

  async function clearFailedCandidates(action, payload = {}) {
    const update = await updateRadarState("financing.radar.clear_failed", (state) => {
      const currentCandidates = Array.isArray(state.financingRadar?.candidates) ? state.financingRadar.candidates : [];
      let changed = 0;
      const candidates = currentCandidates.map(item => {
        if (item.autoIngestStatus !== "failed" || item.workflow?.outcome === "archived") return item;
        changed += 1;
        return {
          ...item, status: "已归档", autoIngestDisposition: "final",
          archivedAt: new Date().toISOString(), archiveReason: "管理员清理失败候选，保留历史产物与重试依据。",
          ...radarCandidateWorkflowPatch(item, RADAR_WORKFLOW_EVENTS.ARCHIVED)
        };
      });
      if (!changed) return { skipWrite: true, changed };
      return { changed, state: withRadarCandidates(state, candidates) };
    }, { actor: payload.actor || "融资雷达管理" });
    if (update.ok === false) return update;
    const changed = update.result?.changed || 0;
    await audit.record("financing.radar.clear_failed", {
      actor: payload.actor || "融资雷达管理",
      changed
    });
    return {
      ok: true,
      action,
      message: changed ? `已归档 ${changed} 条失败候选，历史正文与任务引用已保留。` : "没有需要移除的失败候选。",
      ...(await getStatus())
    };
  }

  async function resetStuckCandidates(action, payload = {}) {
    const update = await updateRadarState("financing.radar.reset_stuck", (state) => {
      let changed = 0;
      const candidates = (state.financingRadar?.candidates || []).map((item) => {
        if (item.autoIngestStatus !== "running") return item;
        changed += 1;
        return resetStuckFinancingCandidate(item);
      });
      if (!changed) return { skipWrite: true, changed };
      return { changed, state: withRadarCandidates(state, candidates) };
    }, { actor: payload.actor || "融资雷达管理" });
    if (update.ok === false) return update;
    const changed = update.result?.changed || 0;
    await audit.record("financing.radar.reset_stuck", { actor: payload.actor || "融资雷达管理", changed });
    return { ok: true, action, message: `已清理 ${changed} 条卡住状态。`, ...(await getStatus()) };
  }

  return {
    getLateArtifact: lateArtifacts.read,
    getStatus,
    saveConfig,
    runAction
  };
}

function createManualEvidenceAdminActions({
  appendAuditEvent, audit, crawlerService, getEditableRuntimeConfig, getModelConfig,
  getRuntimeCrawlerConfig, getStatus, manualEvidenceEvaluator, manualEvidenceSourceStore,
  manualEvidenceWorkService, postgresWikiStore, rootDir, sourceSnapshotMaxBytes
}) {
  const evidenceEvaluator = manualEvidenceEvaluator || createManualEvidenceAiEvaluator({ getModelConfig, appendAuditEvent });
  const manualEvidenceUrlService = createManualEvidenceUrlService({
    crawlerService,
    evidenceEvaluator,
    storeRadarCandidateSourceText: manualEvidenceSourceStore,
    sourceSnapshotMaxBytes,
    rootDir,
    sourceDir: path.join(rootDir, "data", "financing-radar-sources")
  });
  const actionDeps = {
    manualEvidenceWorkService, getEditableRuntimeConfig, getRuntimeCrawlerConfig,
    manualEvidenceUrlService, audit, getStatus
  };
  return {
    evidenceRecoveryReview: createManualEvidenceRecoveryReviewService({
      store: postgresWikiStore,
      readSourceSnapshot: manualEvidenceUrlService.readSourceSnapshot
    }),
    submitEvidenceUrls: createManualEvidenceUrlAction(actionDeps),
    reevaluateEvidence: createManualEvidenceUrlAction({ ...actionDeps, mode: "reevaluate" })
  };
}

function requireLocalAdminStateReader(localAdminStateReader) {
  if (!localAdminStateReader) throw new Error("localAdminStateReader is required when financing radar status store is unavailable");
  return localAdminStateReader;
}

function annotateAutoIngestBlocks(candidates = [], entries = [], config = {}) {
  return (Array.isArray(candidates) ? candidates : []).map((candidate) => {
    const block = buildAutoIngestBlock(candidate, entries, config);
    if (!block) {
      if (!candidate.autoIngestBlock) return candidate;
      const rest = { ...candidate };
      delete rest.autoIngestBlock;
      return rest;
    }
    return { ...candidate, autoIngestBlock: block };
  });
}

function buildAutoIngestBlock(candidate = {}, entries = [], config = {}) {
  const workflowBlock = buildWorkflowAutoIngestBlock(candidate.workflow);
  if (workflowBlock) return workflowBlock;
  if (isTerminalOrActiveAutoIngestCandidate(candidate)) return null;
  const result = inspectAutoIngestAdmission(candidate, entries, config, findRadarCompanyEntry);
  if (result.ok) return null;
  const mapped = mapAutoIngestBlockReason(result.reason, result.detail);
  return {
    blocked: true,
    code: result.reason || "unknown",
    label: mapped.label,
    detail: result.detail || mapped.detail,
    severity: mapped.severity
  };
}

function buildWorkflowAutoIngestBlock(workflow = null) {
  if (!workflow || workflow.outcome !== "blocked") return null;
  const known = {
    source_evidence_not_ready: ["待补证据", "来源正文或业务/融资证据不足，等待自动补证。", "warning"],
    source_evidence_exhausted: ["待新证据", "自动补证次数已耗尽，等待新来源或人工补充证据。", "warning"],
    structured_evidence_insufficient: ["待核验证据", "已保存来源仍无法消除实体或融资事实歧义。", "warning"],
    semantic_normalization_pending: ["待语义核验", "融资主体与投资方等待结构化模型核验。", "warning"],
    semantic_normalization_retry_scheduled: ["语义核验重试", "结构化模型核验失败，已安排自动重试。", "warning"],
    semantic_service_wait: ["模型暂不可用", "保留候选和证据，等待服务恢复后自动核验。", "warning"],
    semantic_service_exhausted: ["服务重试已暂停", "服务恢复探测达到上限，保留候选等待重试。", "warning"],
    semantic_normalization_exhausted: ["语义核验暂停", "语义核验预算已耗尽，等待新材料、模型恢复或人工处理。", "warning"],
    draft_quality_blocked: ["草稿待修复", "草稿已保留，等待自动定点修复或重新审计。", "warning"]
  }[workflow.blockingCode];
  const mapped = known || {
    evidence_pending: ["待补证据", "来源证据仍不足，等待新来源或人工补充证据。", "warning"],
    draft_recoverable: ["草稿待修复", "草稿已保留，等待自动定点修复或重新审计。", "warning"],
    manual_review: ["待人工核验", "实体身份或关键事实仍有歧义，需要人工核验。", "warning"]
  }[workflow.stage];
  if (!mapped) return null;
  return {
    blocked: true,
    code: workflow.blockingCode,
    label: mapped[0],
    detail: mapped[1],
    severity: mapped[2],
    nextAction: workflow.nextAction || "",
    nextActionAt: workflow.nextActionAt || ""
  };
}

function isTerminalOrActiveAutoIngestCandidate(candidate = {}) {
  return candidate.autoIngestStatus === "succeeded"
    || candidate.autoIngestStatus === "running"
    || candidate.autoIngestStatus === "retrying"
    || candidate.autoIngestStatus === "failed"
    || Boolean(candidate.entryId || candidate.autoIngestEntryId);
}

function mapAutoIngestBlockReason(reason = "", detail = "") {
  const labels = {
    "missing-company-name": ["缺公司名", "候选没有可入库的公司名称。", "danger"],
    "entry-deleted": ["已删除，禁止重建", detail || "条目已被人工删除。", "danger"],
    "invalid-company-name": ["非公司主体", detail || "候选名称不像可直接入库的公司主体。", "danger"],
    "auto-ingest-status-final": ["状态已结束", "自动入库状态已结束。", "idle"],
    "retry-attempts-exhausted": ["重试已达上限", "自动入库重试次数已达上限。", "danger"],
    "retry-not-due": ["等待重试", "尚未到下次自动重试时间。", "warning"],
    "auto-ingest-status-blocked": ["状态阻塞", "当前自动入库状态暂不能继续处理。", "warning"],
    "source-url-not-ready": ["缺来源链接", "候选没有可访问的新闻来源链接。", "warning"],
    "financing-signal-not-credible": ["融资信号不足", "轮次、金额或投资方证据不足，暂不能自动入库。", "warning"],
    "foreign-company-signal": ["海外主体", "中文融资雷达暂不自动入库该海外主体。", "warning"],
    "source-evidence-not-ready": ["待补证据", "来源正文或业务/融资证据不足，暂不能自动入库。", "warning"],
    "outside-lookback-window": ["超出回看窗口", "融资日期不在当前雷达回看窗口内。", "idle"],
    "existing-company": ["已有公司", "已匹配到已有公司，当前配置不自动更新。", "idle"]
  };
  const [label, fallbackDetail, severity] = labels[reason] || ["不可自动入库", "自动入库准入未通过。", "warning"];
  return { label, detail: detail || fallbackDetail, severity };
}

function getSchedule(config = {}, latestRun = null, processes = []) {
  const enabled = String(config.enabled || "0") === "1";
  const intervalHours = Math.max(1, Number(config.intervalHours || 6));
  const intervalMs = intervalHours * 60 * 60 * 1000;
  const runAt = String(config.runAt || "").trim();
  const latestAt = latestRun?.at ? Date.parse(latestRun.at) : 0;
  let nextRunAt = "";
  let mode = "interval";
  if (enabled && runAt && /^\d{2}:\d{2}$/.test(runAt)) {
    mode = "daily";
    const now = new Date();
    const [hours, minutes] = runAt.split(":").map(Number);
    const next = new Date(now);
    next.setHours(hours, minutes, 0, 0);
    if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
    nextRunAt = next.toISOString();
  } else if (enabled) {
    const base = latestAt || Date.now();
    nextRunAt = new Date(base + intervalMs).toISOString();
  }
  return {
    enabled,
    mode,
    nextRunAt,
    processCount: processes.length,
    running: processes.length > 0
  };
}

function withRadarCandidates(state = {}, candidates = []) {
  return {
    ...state,
    financingRadar: {
      ...(state.financingRadar || {}),
      candidates,
      updatedAt: new Date().toISOString()
    }
  };
}

module.exports = { createFinancingRadarAdminService, annotateAutoIngestBlocks, buildAutoIngestBlock, buildMetrics, getSchedule };
