const { FINANCING_REPORT_ENV_KEYS } = require("./constants.js");
const { parseDelimitedList } = require("./normalizers.js");
const {
  normalizeCompanyProfileV2Mode
} = require("../../shared-company/company-profile-mode-service.js");

function getOpenDeepResearchApiUrl(value = process.env.OPEN_DEEP_RESEARCH_API_URL) {
  return String(value || "").trim().replace(/\/+$/, "");
}

function getOpenDeepResearchConfig() {
  const baseUrl = getOpenDeepResearchApiUrl();
  const assistantId = process.env.OPEN_DEEP_RESEARCH_ASSISTANT_ID || "";
  const timeoutMs = Number(process.env.OPEN_DEEP_RESEARCH_TIMEOUT_MS || 40 * 60 * 1000);
  return {
    enabled: baseUrl ? "1" : "0",
    configured: Boolean(baseUrl),
    baseUrl,
    assistantId,
    model: process.env.OPEN_DEEP_RESEARCH_MODEL || "",
    searchApi: process.env.OPEN_DEEP_RESEARCH_SEARCH_API || "",
    searchEndpoint: process.env.OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT || "",
    timeoutMinutes: String(Math.max(1, Math.round(timeoutMs / 60000))),
    autoApprove: process.env.INDUSTRY_RESEARCH_AUTO_APPROVE || "0"
  };
}

function getBackgroundTasksConfig() {
  return {
    wikiLintEnabled: process.env.WIKI_LINT_WORKER_ENABLED || "1",
    wikiLintIntervalMinutes: String(Math.max(1, Math.round(Number(process.env.WIKI_LINT_WORKER_INTERVAL_MS || 10 * 60 * 1000) / 60000))),
    subscribedIndustries: parseDelimitedList(process.env.WIKI_SUBSCRIBED_INDUSTRIES || "")
  };
}

function getContentRelationConfig(env = process.env) {
  return {
    workerEnabled: env.CONTENT_RELATION_WORKER_ENABLED === "1",
    reconciliationEnabled: env.CONTENT_RELATION_RECONCILIATION_ENABLED === "1",
    aiExtractionEnabled: env.CONTENT_RELATION_AI_EXTRACTION_ENABLED === "1",
    contentConnectionsEnabled: env.CONTENT_RELATION_CONNECTION_PLANNER_ENABLED === "1",
    modelBudget: {
      maxCalls: readBoundedInteger(env.CONTENT_RELATION_MODEL_MAX_CALLS, 3, 1, 100),
      maxTokens: readBoundedInteger(env.CONTENT_RELATION_MODEL_MAX_TOKENS, 100_000, 1, 2_000_000),
      maxDurationMs: readBoundedInteger(env.CONTENT_RELATION_MODEL_MAX_DURATION_MS, 86_400_000, 60_000, 604_800_000),
      outputTokenLimit: readBoundedInteger(env.CONTENT_RELATION_MODEL_OUTPUT_TOKENS, 4096, 1, 32768)
    },
    connectionPlannerTimeoutMs: readBoundedInteger(
      env.CONTENT_RELATION_CONNECTION_PLANNER_TIMEOUT_MS,
      120_000,
      10_000,
      10 * 60_000
    ),
    legacyGraphWritesEnabled: env.LEGACY_RESEARCH_GRAPH_WRITES_ENABLED !== "0"
  };
}

function getContentRecommendationConfig(env = process.env) {
  return {
    workerEnabled: env.CONTENT_RECOMMENDATION_WORKER_ENABLED === "1",
    reconciliationEnabled: env.CONTENT_RECOMMENDATION_RECONCILIATION_ENABLED === "1"
  };
}

function getCompanyProfileRemediationConfig(env = process.env) {
  return {
    enabled: env.COMPANY_PROFILE_V2_REMEDIATION_ENABLED === "1",
    maxAttempts: readBoundedInteger(env.COMPANY_PROFILE_V2_REMEDIATION_MAX_ATTEMPTS, 3, 1, 5),
    maxDeferredCycles: readBoundedInteger(env.COMPANY_PROFILE_V2_REMEDIATION_MAX_DEFERRED_CYCLES, 3, 0, 12)
  };
}

function getCompanyProfileV2Config(env = process.env) {
  return {
    mode: normalizeCompanyProfileV2Mode(env.COMPANY_PROFILE_V2_MODE)
  };
}

function getEditableCompanyProfileV2Config(env = process.env) {
  const mode = String(env.COMPANY_PROFILE_V2_MODE || "").trim();
  const remediationEnabled = String(env.COMPANY_PROFILE_V2_REMEDIATION_ENABLED || "").trim();
  const maxAttempts = String(env.COMPANY_PROFILE_V2_REMEDIATION_MAX_ATTEMPTS || "").trim();
  const maxDeferredCycles = String(
    env.COMPANY_PROFILE_V2_REMEDIATION_MAX_DEFERRED_CYCLES || ""
  ).trim();
  const effectiveMode = normalizeCompanyProfileV2Mode(mode);
  return {
    mode,
    remediationEnabled,
    maxAttempts,
    maxDeferredCycles,
    effectiveMode,
    effectiveRemediationEnabled: (
      effectiveMode === "write" && remediationEnabled === "1"
    )
  };
}

function readBoundedInteger(value, fallback, min, max) {
  if (value === undefined || value === null || String(value).trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

function getFinancingReportWorkerConfig(env = process.env) {
  return {
    enabled: env.FINANCING_REPORT_WORKER_ENABLED || "0",
    pollMinutes: String(Math.max(1, Math.round(Number(env.FINANCING_REPORT_POLL_MS || 30 * 60 * 1000) / 60000))),
    runOnStart: env.FINANCING_REPORT_RUN_ON_START || "0",
    weeklyEnabled: env.FINANCING_REPORT_WEEKLY_ENABLED || "1",
    weeklyRunDay: env.FINANCING_REPORT_WEEKLY_RUN_DAY || "1",
    weeklyRunAt: env.FINANCING_REPORT_WEEKLY_RUN_AT || "09:00",
    weeklyLookbackDays: env.FINANCING_REPORT_WEEKLY_LOOKBACK_DAYS || "7",
    monthlyEnabled: env.FINANCING_REPORT_MONTHLY_ENABLED || "1",
    monthlyRunDays: env.FINANCING_REPORT_MONTHLY_RUN_DAYS || "1",
    monthlyRunAt: env.FINANCING_REPORT_MONTHLY_RUN_AT || "09:30",
    monthlyLookbackDays: env.FINANCING_REPORT_MONTHLY_LOOKBACK_DAYS || "31",
    semiannualEnabled: env.FINANCING_REPORT_SEMIANNUAL_ENABLED || "1",
    semiannualRunMonths: env.FINANCING_REPORT_SEMIANNUAL_RUN_MONTHS || "1,7",
    semiannualRunDay: env.FINANCING_REPORT_SEMIANNUAL_RUN_DAY || "1",
    semiannualRunAt: env.FINANCING_REPORT_SEMIANNUAL_RUN_AT || "10:00",
    semiannualLookbackDays: env.FINANCING_REPORT_SEMIANNUAL_LOOKBACK_DAYS || "365"
  };
}

function getReportDeliverySchedulerConfig(env = process.env) {
  return {
    ...getFinancingReportWorkerConfig(env),
    enabled: env.REPORT_DELIVERY_SCHEDULER_ENABLED || "0"
  };
}

function getFinancingRadarConfig(env = process.env) {
  return {
    enabled: env.FINANCING_RADAR_WORKER_ENABLED || "0",
    intervalHours: String(Math.max(1, Math.round(Number(env.FINANCING_RADAR_INTERVAL_MS || 6 * 60 * 60 * 1000) / 3600000))),
    runAt: env.FINANCING_RADAR_RUN_AT || "",
    runOnStart: env.FINANCING_RADAR_RUN_ON_START || "0",
    lookbackDays: env.FINANCING_RADAR_LOOKBACK_DAYS || "7",
    maxCandidates: env.FINANCING_RADAR_MAX_CANDIDATES || "30",
    historyMaxCandidates: env.FINANCING_RADAR_HISTORY_MAX_CANDIDATES || "200",
    autoIngestEnabled: env.FINANCING_RADAR_AUTO_INGEST_ENABLED || "1",
    autoIngestMaxPerRun: env.FINANCING_RADAR_AUTO_INGEST_MAX_PER_RUN || "1",
    autoIngestMaxAttempts: env.FINANCING_RADAR_AUTO_INGEST_MAX_ATTEMPTS || "",
    autoIngestMaxActiveJobs: env.FINANCING_RADAR_AUTO_INGEST_MAX_ACTIVE_JOBS || "",
    autoUpdateExisting: env.FINANCING_RADAR_AUTO_UPDATE_EXISTING || "1",
    feishuNotifyEnabled: env.FINANCING_RADAR_FEISHU_NOTIFY_ENABLED || "1",
    searchTimeoutSeconds: String(Math.max(5, Math.round(Number(env.FINANCING_RADAR_SEARCH_TIMEOUT_MS || 30000) / 1000)))
  };
}

function getFinancingRadarDraftPublicationConfig(env = process.env) {
  return {
    maxAgeDays: String(env.FINANCING_RADAR_DRAFT_PUBLICATION_MAX_AGE_DAYS || "7")
  };
}

function getDraftReviewRetentionConfig(env = process.env) {
  return {
    maxAgeDays: String(env.DRAFT_REVIEW_RETENTION_DAYS || "7"),
    maxPerRun: String(env.DRAFT_REVIEW_RETENTION_MAX_PER_RUN || "500")
  };
}

function getPipelineRecoveryConfig(env = process.env) {
  return {
    maxAttempts: readBoundedInteger(env.PIPELINE_RECOVERY_MAX_ATTEMPTS, 2, 1, 5),
    maxDurationMs: readBoundedInteger(env.PIPELINE_RECOVERY_MAX_DURATION_MS, 1800000, 60000, 3600000),
    retentionMs: readBoundedInteger(env.PIPELINE_RECOVERY_RETENTION_DAYS, 30, 1, 365) * 86400000
  };
}

module.exports = {
  FINANCING_REPORT_ENV_KEYS,
  getBackgroundTasksConfig,
  getEditableCompanyProfileV2Config,
  getCompanyProfileRemediationConfig,
  getCompanyProfileV2Config,
  getContentRelationConfig,
  getContentRecommendationConfig,
  getDraftReviewRetentionConfig,
  getFinancingRadarDraftPublicationConfig,
  getFinancingRadarConfig,
  getFinancingReportWorkerConfig,
  getReportDeliverySchedulerConfig,
  getOpenDeepResearchApiUrl,
  getOpenDeepResearchConfig,
  getPipelineRecoveryConfig
};
