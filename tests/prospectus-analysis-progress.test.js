"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createProspectusOdrProgressReporter,
  createProspectusSearchProgressTracker,
  buildDossierMonitor,
  buildFactAuditMonitor
} = require("../industry-prospectus/prospectus-analysis-progress-service.js");
const { createJobResultPresenter } = require("../storage/jobs/job-result-presenter.js");
const { createJobContext } = require("../storage/jobs/job-context.js");

test("prospectus ODR progress exposes phase evidence counts duration and thread", () => {
  const events = [];
  let current = "2026-07-22T00:00:00.000Z";
  const reporter = createProspectusOdrProgressReporter({
    reportProgress: (event) => events.push(event),
    stage: "prospectus-analysis",
    message: "正在生成报告。",
    activity: "analysis",
    now: () => current
  });
  current = "2026-07-22T00:02:05.000Z";
  reporter.heartbeat({
    threadId: "thread_1",
    status: "researching",
    progress: { phase: "search_web", step: 4, researchNotes: 8, discoveredSources: 13 }
  });
  current = "2026-07-22T00:03:00.000Z";
  reporter.complete({ reportLength: 12000, sourceCount: 9, completeMessage: "报告完成。" });

  assert.equal(events[0].monitor.phaseLabel, "网页检索");
  assert.equal(events[0].monitor.elapsedSeconds, 125);
  assert.match(events[0].detail, /研究笔记 8/);
  assert.equal(events[1].monitor.threadId, "thread_1");
  assert.equal(events[1].monitor.reportChars, 12000);
  assert.equal(events[1].monitor.sourceCount, 9);
  assert.equal(events[1].status, "success");
});

test("prospectus search progress counts successes failures candidates and accepted sources", () => {
  const events = [];
  const tracker = createProspectusSearchProgressTracker({
    reportProgress: (event) => events.push(event),
    totalQueries: 3
  });
  tracker.report({ section: "技术" }, { ok: true, candidateCount: 4 });
  tracker.report({ section: "治理" }, { ok: false, error: "timeout" });
  tracker.report({ section: "估值" }, { ok: true, candidateCount: 2 });
  tracker.complete({ acceptedSourceCount: 3, rejectedSourceCount: 1 });

  const monitor = events.at(-1).monitor;
  assert.equal(monitor.completedQueries, 3);
  assert.equal(monitor.successfulQueries, 2);
  assert.equal(monitor.failedQueries, 1);
  assert.equal(monitor.candidateSourceCount, 6);
  assert.equal(monitor.acceptedSourceCount, 3);
  assert.equal(events.at(-1).status, "warning");
});

test("prospectus dossier and fact audit monitors expose quality counters", () => {
  assert.deepEqual(buildDossierMonitor({
    claims: [{ status: "verified" }, { status: "not_found" }],
    evidence: [{}, {}, {}],
    technicalArtifacts: [{}],
    unresolvedQuestions: [{}, {}],
    coverage: { tierABSourceCount: 2, independentBenchmarkCount: 1, claimCoverageRatio: 0.5 }
  }), {
    kind: "prospectus",
    activity: "evidence_dossier",
    claimCount: 2,
    verifiedClaimCount: 1,
    evidenceCount: 3,
    acceptedExternalInsightCount: 0,
    attributedExternalInsightCount: 0,
    conclusionEligibleExternalInsightCount: 0,
    tierABSourceCount: 2,
    technicalArtifactCount: 1,
    independentBenchmarkCount: 1,
    unresolvedQuestionCount: 2,
    claimCoverageRatio: 0.5,
    anonymousMappingCount: 0,
    verifiedAnonymousMappingCount: 0,
    verifiedFactCount: 0,
    factLedgerDiagnosticCount: 0,
    generationStatus: "",
    method: ""
  });
  assert.equal(buildFactAuditMonitor({
    checked: ["客户", "财务"],
    findings: [{ severity: "high" }, { severity: "medium" }],
    generation: { auditLanes: ["correction_reaudit"], targetFindingCount: 2 }
  }).blockingFindingCount, 1);
  assert.equal(buildFactAuditMonitor({
    generation: { auditLanes: ["correction_reaudit"], targetFindingCount: 2 },
    hypothesisWarningCount: 1
  }).targetFindingCount, 2);
  assert.equal(buildFactAuditMonitor({ hypothesisWarningCount: 1 }).hypothesisFindingCount, 1);
});

test("job progress keeps whitelisted prospectus metrics and drops unknown ODR state", () => {
  const presenter = createJobResultPresenter();
  const job = { progress: null, progressEvents: [] };
  const context = createJobContext({
    jobId: "job_1",
    controller: new AbortController(),
    job,
    mergeCheckpoint: (current, patch) => ({ ...current, ...patch }),
    persistJob: async () => {},
    retainProgressEvents: presenter.retainProgressEvents,
    sanitizeProgressEvent: presenter.sanitizeProgressEvent
  });

  context.reportProgress({
    stage: "prospectus-analysis",
    message: "研究中",
    monitor: {
      kind: "prospectus",
      activity: "analysis",
      threadId: "thread_1",
      researchNotes: 7,
      inputChars: 42000,
      maxTokens: 12000,
      targetFindingCount: 2,
      isolatedFindingCount: 1,
      hypothesisFindingCount: 1,
      totalPageCount: 450,
      skippedTrailingPageCount: 1,
      targetPageCount: 0,
      pendingBatchCount: 0,
      skippedPageRanges: "450",
      removedRatio: 0.03,
      fallbackUsed: false,
      apiKey: "must-not-leak",
      rawState: { messages: ["secret"] }
    }
  });

  assert.deepEqual(job.progress.monitor, {
    kind: "prospectus",
    activity: "analysis",
    threadId: "thread_1",
    researchNotes: 7,
    inputChars: 42000,
    maxTokens: 12000,
    targetFindingCount: 2,
    isolatedFindingCount: 1,
    hypothesisFindingCount: 1,
    totalPageCount: 450,
    skippedTrailingPageCount: 1,
    targetPageCount: 0,
    pendingBatchCount: 0,
    skippedPageRanges: "450",
    removedRatio: 0.03,
    fallbackUsed: false
  });
  assert.equal(Object.hasOwn(job.progress.monitor, "apiKey"), false);
  assert.equal(Object.hasOwn(job.progress.monitor, "rawState"), false);
});

test("job context exposes checkpoints written during the current run", async () => {
  const job = { checkpoint: null, progress: null, progressEvents: [] };
  const context = createJobContext({
    jobId: "job_checkpoint",
    controller: new AbortController(),
    job,
    mergeCheckpoint: (current, patch) => ({ ...(current || {}), ...patch }),
    persistJob: async (running, patch) => {
      running.checkpoint = patch.updateCheckpoint(running.checkpoint);
      return { ok: true };
    },
    retainProgressEvents: (events) => events,
    sanitizeProgressEvent: (event) => event
  });

  await context.checkpoint({ openDeepResearch: { threadId: "thread_live", runId: "run_live" } });

  assert.equal(context.checkpointData.openDeepResearch.threadId, "thread_live");
  assert.equal(context.checkpointData.openDeepResearch.runId, "run_live");
});

test("job progress keeps structured dossier mapping and fail-closed metrics", () => {
  const presenter = createJobResultPresenter();
  const event = presenter.sanitizeProgressEvent({
    stage: "prospectus-evidence-dossier",
    monitor: {
      kind: "prospectus",
      activity: "evidence_dossier",
      method: "structured_json_model",
      generationStatus: "complete",
      anonymousMappingCount: 3,
      verifiedAnonymousMappingCount: 1,
      failClosed: true,
      rawResponse: "must-not-leak"
    }
  });

  assert.deepEqual(event.monitor, {
    kind: "prospectus",
    activity: "evidence_dossier",
    method: "structured_json_model",
    generationStatus: "complete",
    anonymousMappingCount: 3,
    verifiedAnonymousMappingCount: 1,
    failClosed: true
  });
});
