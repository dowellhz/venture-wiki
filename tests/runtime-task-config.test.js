"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { testEnv } = require("./helpers/env.js");
const task = require("../shared/runtime-config/task-config.js");
const {
  collectDueFinancingReportJobs
} = require("../financing-trends/financing-report-schedule-service.js");

async function withEnv(values, action) {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, testEnv[key]]));
  try {
    for (const [key, value] of Object.entries(values)) testEnv[key] = value;
    return await action();
  } finally {
    for (const [key, value] of Object.entries(previous)) value === undefined ? delete testEnv[key] : testEnv[key] = value;
  }
}

test("task config returns safe defaults and trims deep research URLs", () => {
  assert.equal(task.getOpenDeepResearchApiUrl(" https://research.test/// "), "https://research.test");
  assert.equal(task.getOpenDeepResearchApiUrl(""), "");
  assert.equal(task.getBackgroundTasksConfig().wikiLintEnabled.length > 0, true);
  assert.equal(task.getFinancingReportWorkerConfig().weeklyRunAt.length > 0, true);
  assert.equal(task.getFinancingRadarConfig().autoIngestMaxPerRun, "1");
  assert.deepEqual(task.getFinancingRadarDraftPublicationConfig({}), { maxAgeDays: "7" });
  assert.deepEqual(task.getDraftReviewRetentionConfig({}), { maxAgeDays: "7", maxPerRun: "500" });
  assert.deepEqual(task.getContentRelationConfig({}), {
    workerEnabled: false,
    reconciliationEnabled: false,
    aiExtractionEnabled: false,
    contentConnectionsEnabled: false,
    modelBudget: { maxCalls: 3, maxTokens: 100_000, maxDurationMs: 86_400_000, outputTokenLimit: 4096 },
    connectionPlannerTimeoutMs: 120_000,
    legacyGraphWritesEnabled: true
  });
  assert.deepEqual(task.getCompanyProfileRemediationConfig({}), {
    enabled: false,
    maxAttempts: 3,
    maxDeferredCycles: 3
  });
  assert.deepEqual(task.getCompanyProfileV2Config({}), { mode: "off" });
  assert.equal(Array.isArray(task.FINANCING_REPORT_ENV_KEYS), true);
});

test("report delivery scheduler uses its owner toggle independently from the compatibility worker", () => {
  const config = task.getReportDeliverySchedulerConfig({
    FINANCING_REPORT_WORKER_ENABLED: "0",
    REPORT_DELIVERY_SCHEDULER_ENABLED: "1",
    FINANCING_REPORT_WEEKLY_ENABLED: "1",
    FINANCING_REPORT_WEEKLY_RUN_DAY: "1",
    FINANCING_REPORT_WEEKLY_RUN_AT: "09:00"
  });

  assert.equal(config.enabled, "1");
  assert.equal(config.weeklyEnabled, "1");
  assert.equal(config.weeklyRunDay, "1");
  assert.equal(config.weeklyRunAt, "09:00");
  assert.equal(collectDueFinancingReportJobs(
    { ...config, monthlyEnabled: "0", semiannualEnabled: "0" },
    { lastRuns: {} },
    new Date("2026-10-19T09:05:00+08:00")
  ).length, 1);
  assert.equal(task.getFinancingReportWorkerConfig({
    FINANCING_REPORT_WORKER_ENABLED: "0",
    REPORT_DELIVERY_SCHEDULER_ENABLED: "1"
  }).enabled, "0");
});

test("task config reflects explicitly configured worker schedules", async () => {
  await withEnv({
    OPEN_DEEP_RESEARCH_API_URL: "https://research.test/", OPEN_DEEP_RESEARCH_ASSISTANT_ID: "assistant",
    OPEN_DEEP_RESEARCH_TIMEOUT_MS: "120000", OPEN_DEEP_RESEARCH_MODEL: "model",
    OPEN_DEEP_RESEARCH_SEARCH_API: "bing", OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT: "endpoint", INDUSTRY_RESEARCH_AUTO_APPROVE: "1",
    WIKI_LINT_WORKER_ENABLED: "0", WIKI_LINT_WORKER_INTERVAL_MS: "120000", WIKI_SUBSCRIBED_INDUSTRIES: "AI,医疗",
    FINANCING_REPORT_WORKER_ENABLED: "1", FINANCING_REPORT_POLL_MS: "60000", FINANCING_REPORT_RUN_ON_START: "1",
    FINANCING_REPORT_WEEKLY_ENABLED: "0", FINANCING_REPORT_WEEKLY_RUN_DAY: "5", FINANCING_REPORT_WEEKLY_RUN_AT: "11:00", FINANCING_REPORT_WEEKLY_LOOKBACK_DAYS: "9",
    FINANCING_REPORT_MONTHLY_ENABLED: "0", FINANCING_REPORT_MONTHLY_RUN_DAYS: "2,17", FINANCING_REPORT_MONTHLY_RUN_AT: "12:00", FINANCING_REPORT_MONTHLY_LOOKBACK_DAYS: "32",
    FINANCING_REPORT_SEMIANNUAL_ENABLED: "0", FINANCING_REPORT_SEMIANNUAL_RUN_MONTHS: "3,9", FINANCING_REPORT_SEMIANNUAL_RUN_DAY: "2", FINANCING_REPORT_SEMIANNUAL_RUN_AT: "13:00", FINANCING_REPORT_SEMIANNUAL_LOOKBACK_DAYS: "366",
    FINANCING_RADAR_WORKER_ENABLED: "1", FINANCING_RADAR_INTERVAL_MS: "7200000", FINANCING_RADAR_RUN_AT: "08:00", FINANCING_RADAR_RUN_ON_START: "1",
    FINANCING_RADAR_LOOKBACK_DAYS: "8", FINANCING_RADAR_MAX_CANDIDATES: "40", FINANCING_RADAR_AUTO_INGEST_ENABLED: "0",
    FINANCING_RADAR_HISTORY_MAX_CANDIDATES: "250", FINANCING_RADAR_AUTO_INGEST_MAX_PER_RUN: "3",
    FINANCING_RADAR_DRAFT_PUBLICATION_MAX_AGE_DAYS: "6",
    DRAFT_REVIEW_RETENTION_DAYS: "8", DRAFT_REVIEW_RETENTION_MAX_PER_RUN: "300",
    FINANCING_RADAR_AUTO_INGEST_MAX_ACTIVE_JOBS: "2",
    FINANCING_RADAR_AUTO_UPDATE_EXISTING: "0", FINANCING_RADAR_FEISHU_NOTIFY_ENABLED: "0", FINANCING_RADAR_SEARCH_TIMEOUT_MS: "10000"
  }, () => {
    assert.deepEqual(task.getOpenDeepResearchConfig(), {
      enabled: "1", configured: true, baseUrl: "https://research.test", assistantId: "assistant", model: "model",
      searchApi: "bing", searchEndpoint: "endpoint", timeoutMinutes: "2", autoApprove: "1"
    });
    assert.deepEqual(task.getBackgroundTasksConfig(), { wikiLintEnabled: "0", wikiLintIntervalMinutes: "2", subscribedIndustries: ["AI", "医疗"] });
    assert.equal(task.getFinancingReportWorkerConfig().semiannualLookbackDays, "366");
    assert.deepEqual(task.getFinancingRadarConfig(), {
      enabled: "1", intervalHours: "2", runAt: "08:00", runOnStart: "1", lookbackDays: "8", maxCandidates: "40",
      historyMaxCandidates: "250", autoIngestEnabled: "0", autoIngestMaxPerRun: "3", autoIngestMaxAttempts: "", autoIngestMaxActiveJobs: "2",
      autoUpdateExisting: "0", feishuNotifyEnabled: "0", searchTimeoutSeconds: "10"
    });
    assert.deepEqual(task.getFinancingRadarDraftPublicationConfig(testEnv), { maxAgeDays: "6" });
    assert.deepEqual(task.getDraftReviewRetentionConfig(testEnv), { maxAgeDays: "8", maxPerRun: "300" });
    assert.deepEqual(task.getContentRelationConfig({
      CONTENT_RELATION_WORKER_ENABLED: "1",
      CONTENT_RELATION_RECONCILIATION_ENABLED: "1",
      CONTENT_RELATION_AI_EXTRACTION_ENABLED: "1",
      CONTENT_RELATION_CONNECTION_PLANNER_ENABLED: "1",
      CONTENT_RELATION_CONNECTION_PLANNER_TIMEOUT_MS: "90000",
      LEGACY_RESEARCH_GRAPH_WRITES_ENABLED: "0"
    }), {
      workerEnabled: true,
      reconciliationEnabled: true,
      aiExtractionEnabled: true,
      contentConnectionsEnabled: true,
      modelBudget: { maxCalls: 3, maxTokens: 100_000, maxDurationMs: 86_400_000, outputTokenLimit: 4096 },
      connectionPlannerTimeoutMs: 90_000,
      legacyGraphWritesEnabled: false
    });
    assert.equal(task.getContentRelationConfig({
      CONTENT_RELATION_CONNECTION_PLANNER_TIMEOUT_MS: "9999999"
    }).connectionPlannerTimeoutMs, 10 * 60_000);
    assert.deepEqual(task.getCompanyProfileRemediationConfig({
      COMPANY_PROFILE_V2_REMEDIATION_ENABLED: "1",
      COMPANY_PROFILE_V2_REMEDIATION_MAX_ATTEMPTS: "9",
      COMPANY_PROFILE_V2_REMEDIATION_MAX_DEFERRED_CYCLES: "-1"
    }), {
      enabled: true,
      maxAttempts: 5,
      maxDeferredCycles: 0
    });
    assert.deepEqual(task.getCompanyProfileRemediationConfig({
      COMPANY_PROFILE_V2_REMEDIATION_ENABLED: "0",
      COMPANY_PROFILE_V2_REMEDIATION_MAX_ATTEMPTS: "",
      COMPANY_PROFILE_V2_REMEDIATION_MAX_DEFERRED_CYCLES: ""
    }), {
      enabled: false,
      maxAttempts: 3,
      maxDeferredCycles: 3
    });
    assert.deepEqual(task.getCompanyProfileV2Config({
      COMPANY_PROFILE_V2_MODE: "shadow"
    }), { mode: "shadow" });
    assert.deepEqual(task.getCompanyProfileV2Config({
      COMPANY_PROFILE_V2_MODE: "unexpected"
    }), { mode: "off" });
    assert.deepEqual(task.getEditableCompanyProfileV2Config({}), {
      mode: "",
      remediationEnabled: "",
      maxAttempts: "",
      maxDeferredCycles: "",
      effectiveMode: "off",
      effectiveRemediationEnabled: false
    });
    assert.deepEqual(task.getEditableCompanyProfileV2Config({
      COMPANY_PROFILE_V2_MODE: "write",
      COMPANY_PROFILE_V2_REMEDIATION_ENABLED: "1",
      COMPANY_PROFILE_V2_REMEDIATION_MAX_ATTEMPTS: "4",
      COMPANY_PROFILE_V2_REMEDIATION_MAX_DEFERRED_CYCLES: "6"
    }), {
      mode: "write",
      remediationEnabled: "1",
      maxAttempts: "4",
      maxDeferredCycles: "6",
      effectiveMode: "write",
      effectiveRemediationEnabled: true
    });
  });
});

test("radar editable attempt budget reflects the actual configured value without displaying a runtime default", () => {
  assert.equal(task.getFinancingRadarConfig({}).autoIngestMaxAttempts, "");
  assert.equal(task.getFinancingRadarConfig({ FINANCING_RADAR_AUTO_INGEST_MAX_ATTEMPTS: "5" }).autoIngestMaxAttempts, "5");
});
