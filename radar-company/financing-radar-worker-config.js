"use strict";

const {
  normalizeTimeOfDay,
  readPositiveInt,
  readPositiveNumber
} = require("./worker-runtime.js");

const DEFAULT_AUTO_INGEST_RETRY_DELAY_MS = 30 * 60 * 1000;
const DEFAULT_AUTO_INGEST_MAX_ATTEMPTS = 2;

function createFinancingRadarWorkerConfigReader(deps = {}) {
  const getRuntimeEnvValue = deps.getRuntimeEnvValue || (() => "");
  const defaults = {
    intervalMs: 6 * 60 * 60 * 1000,
    serverBaseUrl: "http://127.0.0.1:1234",
    itjuziRssUrl: "https://www.itjuzi.com/api/telegraph.xml",
    maxSearchQueries: 4,
    maxHydratedPages: 6,
    extractionPageChars: 2500,
    extractionTotalChars: 12000,
    candidateSourceTextChars: 3000,
    candidateSourcePreviewChars: 800,
    autoIngestRetryDelayMs: DEFAULT_AUTO_INGEST_RETRY_DELAY_MS,
    autoIngestMaxAttempts: DEFAULT_AUTO_INGEST_MAX_ATTEMPTS,
    autoIngestQueueStaleMs: 30 * 60 * 1000,
    schedulingRecoveryMaxAttempts: 3,
    schedulingRecoveryMaxAgeMs: 7 * 86400000,
    autoIngestCandidateWorkLeaseMs: 15 * 60 * 1000,
    autoIngestReviewRecoveryMaxPerRun: 3,
    autoIngestNameCorrectionEnabled: true,
    autoIngestNameCorrectionMaxPerRun: 1,
    autoIngestNameCorrectionMaxAttempts: 3,
    autoIngestNameCorrectionRetryDelayMs: 6 * 60 * 60 * 1000,
    autoIngestNameCorrectionTimeoutMs: 30 * 1000,
    autoIngestSourceHydrationMaxPerRun: 3,
    autoIngestSourceHydrationMaxPages: 3,
    autoIngestSourceHydrationRetryDelayMs: 6 * 60 * 60 * 1000,
    autoIngestSourceHydrationMaxAttempts: 3,
    aiSemanticNormalizationBacklogMaxPerRun: 2,
    aiSemanticNormalizationMaxAttempts: 3,
    aiSemanticNormalizationRetryDelayMs: 15 * 60 * 1000,
    identityEvidenceMinSources: 2,
    identityEvidenceMaxPages: 6,
    identityResolutionMaxAttempts: 3,
    identityResolutionRetryDelayMs: 6 * 60 * 60 * 1000,
    ...(deps.defaults || {})
  };

  function readSyncFallback() {
    return {
      enabled: String(getRuntimeEnvValue("FINANCING_RADAR_WORKER_ENABLED") || "0") !== "0",
      intervalMs: readPositiveInt(getRuntimeEnvValue("FINANCING_RADAR_INTERVAL_MS"), defaults.intervalMs),
      runAt: normalizeTimeOfDay(getRuntimeEnvValue("FINANCING_RADAR_RUN_AT") || ""),
      runOnStart: String(getRuntimeEnvValue("FINANCING_RADAR_RUN_ON_START") || "0") !== "0"
    };
  }

  function read(env = new Map()) {
    const readValue = createConfigValueReader(env, getRuntimeEnvValue);
    const webSearchProvider = String(readValue("WEB_SEARCH_PROVIDER", "deepseek")).trim().toLowerCase() || "deepseek";
    const webSearchApiKey = readValue("WEB_SEARCH_API_KEY");
    const deepseekApiKey = readValue("DEEPSEEK_API_KEY");
    const extractionApiKey = deepseekApiKey || (webSearchProvider === "bocha" ? "" : webSearchApiKey);
    const extractionBaseUrl = normalizeAnthropicMessagesUrl(
      readValue("FINANCING_RADAR_EXTRACTION_BASE_URL")
        || (webSearchProvider === "bocha" ? "" : readValue("WEB_SEARCH_BASE_URL"))
        || "https://api.deepseek.com/anthropic/v1/messages"
    );
    return {
      enabled: String(readValue("FINANCING_RADAR_WORKER_ENABLED", "0")) !== "0",
      intervalMs: readPositiveInt(readValue("FINANCING_RADAR_INTERVAL_MS"), defaults.intervalMs),
      runAt: normalizeTimeOfDay(readValue("FINANCING_RADAR_RUN_AT")),
      runOnStart: String(readValue("FINANCING_RADAR_RUN_ON_START", "0")) !== "0",
      lookbackDays: readPositiveInt(readValue("FINANCING_RADAR_LOOKBACK_DAYS"), 7),
      draftPublicationMaxAgeDays: readPositiveInt(
        readValue("FINANCING_RADAR_DRAFT_PUBLICATION_MAX_AGE_DAYS"),
        7
      ),
      maxCandidates: readPositiveInt(readValue("FINANCING_RADAR_MAX_CANDIDATES"), 30),
      historyMaxCandidates: readPositiveInt(readValue("FINANCING_RADAR_HISTORY_MAX_CANDIDATES"), 200),
      configuredSearchEnabled: String(readValue("FINANCING_RADAR_CONFIGURED_SEARCH_ENABLED", "0")) !== "0",
      maxSearchQueries: readPositiveInt(readValue("FINANCING_RADAR_MAX_SEARCH_QUERIES"), defaults.maxSearchQueries),
      extractionMaxPages: readPositiveInt(readValue("FINANCING_RADAR_EXTRACTION_MAX_PAGES"), defaults.maxHydratedPages),
      extractionPageChars: readPositiveInt(readValue("FINANCING_RADAR_EXTRACTION_PAGE_CHARS"), defaults.extractionPageChars),
      extractionTotalChars: readPositiveInt(readValue("FINANCING_RADAR_EXTRACTION_TOTAL_CHARS"), defaults.extractionTotalChars),
      aiSemanticNormalizationEnabled: String(readValue(
        "FINANCING_RADAR_AI_SEMANTIC_NORMALIZATION_ENABLED",
        readValue("FINANCING_RADAR_AI_NAME_NORMALIZATION_ENABLED", "1")
      )) !== "0",
      aiSemanticNormalizationMinConfidence: readPositiveNumber(readValue(
        "FINANCING_RADAR_AI_SEMANTIC_NORMALIZATION_MIN_CONFIDENCE",
        readValue("FINANCING_RADAR_AI_NAME_NORMALIZATION_MIN_CONFIDENCE")
      ), 0.7),
      aiSemanticNormalizationMaxPerRun: readPositiveInt(readValue(
        "FINANCING_RADAR_AI_SEMANTIC_NORMALIZATION_MAX_PER_RUN",
        readValue("FINANCING_RADAR_AI_NAME_NORMALIZATION_MAX_PER_RUN")
      ), 8),
      aiSemanticNormalizationBacklogMaxPerRun: readPositiveInt(
        readValue("FINANCING_RADAR_AI_SEMANTIC_NORMALIZATION_BACKLOG_MAX_PER_RUN"),
        defaults.aiSemanticNormalizationBacklogMaxPerRun
      ),
      aiSemanticNormalizationMaxAttempts: readPositiveInt(
        readValue("FINANCING_RADAR_AI_SEMANTIC_NORMALIZATION_MAX_ATTEMPTS"),
        defaults.aiSemanticNormalizationMaxAttempts
      ),
      aiSemanticNormalizationRetryDelayMs: readPositiveInt(
        readValue("FINANCING_RADAR_AI_SEMANTIC_NORMALIZATION_RETRY_DELAY_MS"),
        defaults.aiSemanticNormalizationRetryDelayMs
      ),
      identityEvidenceMinSources: readPositiveInt(
        readValue("FINANCING_RADAR_IDENTITY_EVIDENCE_MIN_SOURCES"),
        defaults.identityEvidenceMinSources
      ),
      identityEvidenceMaxPages: readPositiveInt(
        readValue("FINANCING_RADAR_IDENTITY_EVIDENCE_MAX_PAGES"),
        defaults.identityEvidenceMaxPages
      ),
      identityResolutionMaxAttempts: readPositiveInt(
        readValue("FINANCING_RADAR_IDENTITY_RESOLUTION_MAX_ATTEMPTS"),
        defaults.identityResolutionMaxAttempts
      ),
      identityResolutionRetryDelayMs: readPositiveInt(
        readValue("FINANCING_RADAR_IDENTITY_RESOLUTION_RETRY_DELAY_MS"),
        defaults.identityResolutionRetryDelayMs
      ),
      candidateSourceTextChars: readPositiveInt(readValue("FINANCING_RADAR_CANDIDATE_SOURCE_TEXT_CHARS"), defaults.candidateSourceTextChars),
      candidateSourcePreviewChars: readPositiveInt(readValue("FINANCING_RADAR_CANDIDATE_SOURCE_PREVIEW_CHARS"), defaults.candidateSourcePreviewChars),
      timeoutMs: readPositiveInt(readValue("FINANCING_RADAR_SEARCH_TIMEOUT_MS"), 30000),
      apiKey: webSearchApiKey || deepseekApiKey,
      model: readValue("WEB_SEARCH_MODEL", "deepseek-v4-flash"),
      baseUrl: webSearchProvider === "bocha"
        ? readValue("WEB_SEARCH_BASE_URL", "https://api.bochaai.com/v1/web-search")
        : normalizeAnthropicMessagesUrl(readValue("WEB_SEARCH_BASE_URL", "https://api.deepseek.com/anthropic/v1/messages")),
      extractionApiKey,
      extractionModel: readValue("FINANCING_RADAR_EXTRACTION_MODEL") || readValue("WEB_SEARCH_MODEL", "deepseek-v4-flash"),
      extractionBaseUrl,
      tool: readValue("WEB_SEARCH_TOOL", "web_search_20250305"),
      maxUses: readPositiveInt(readValue("WEB_SEARCH_MAX_USES"), 1),
      autoIngestEnabled: String(readValue("FINANCING_RADAR_AUTO_INGEST_ENABLED", "0")) !== "0",
      autoIngestMaxPerRun: readPositiveInt(readValue("FINANCING_RADAR_AUTO_INGEST_MAX_PER_RUN"), 1),
      autoIngestMaxActiveJobs: readPositiveInt(readValue("FINANCING_RADAR_AUTO_INGEST_MAX_ACTIVE_JOBS"), 1),
      autoIngestRetryDelayMs: readPositiveInt(readValue("FINANCING_RADAR_AUTO_INGEST_RETRY_DELAY_MS"), defaults.autoIngestRetryDelayMs),
      autoIngestMaxAttempts: readPositiveInt(readValue("FINANCING_RADAR_AUTO_INGEST_MAX_ATTEMPTS"), defaults.autoIngestMaxAttempts),
      schedulingRecoveryMaxAttempts: readPositiveInt(readValue("FINANCING_RADAR_SCHEDULING_RECOVERY_MAX_ATTEMPTS"), defaults.schedulingRecoveryMaxAttempts),
      schedulingRecoveryMaxAgeMs: readPositiveInt(readValue("FINANCING_RADAR_SCHEDULING_RECOVERY_MAX_AGE_MS"), defaults.schedulingRecoveryMaxAgeMs),
      autoIngestQueueStaleMs: readPositiveInt(
        readValue("FINANCING_RADAR_AUTO_INGEST_QUEUE_STALE_MS"),
        defaults.autoIngestQueueStaleMs
      ),
      autoIngestCandidateWorkLeaseMs: readPositiveInt(
        readValue("FINANCING_RADAR_AUTO_INGEST_CANDIDATE_WORK_LEASE_MS"),
        defaults.autoIngestCandidateWorkLeaseMs
      ),
      autoIngestReviewRecoveryMaxPerRun: readPositiveInt(
        readValue("FINANCING_RADAR_AUTO_INGEST_REVIEW_RECOVERY_MAX_PER_RUN"),
        defaults.autoIngestReviewRecoveryMaxPerRun
      ),
      autoIngestNameCorrectionEnabled: String(readValue("FINANCING_RADAR_AUTO_INGEST_NAME_CORRECTION_ENABLED", "1")) !== "0",
      autoIngestNameCorrectionMaxPerRun: readPositiveInt(readValue("FINANCING_RADAR_AUTO_INGEST_NAME_CORRECTION_MAX_PER_RUN"), defaults.autoIngestNameCorrectionMaxPerRun),
      autoIngestNameCorrectionMaxAttempts: readPositiveInt(readValue("FINANCING_RADAR_AUTO_INGEST_NAME_CORRECTION_MAX_ATTEMPTS"), defaults.autoIngestNameCorrectionMaxAttempts),
      autoIngestNameCorrectionRetryDelayMs: readPositiveInt(readValue("FINANCING_RADAR_AUTO_INGEST_NAME_CORRECTION_RETRY_DELAY_MS"), defaults.autoIngestNameCorrectionRetryDelayMs),
      autoIngestNameCorrectionTimeoutMs: readPositiveInt(readValue("FINANCING_RADAR_AUTO_INGEST_NAME_CORRECTION_TIMEOUT_MS"), defaults.autoIngestNameCorrectionTimeoutMs),
      autoIngestSourceHydrationEnabled: String(readValue("FINANCING_RADAR_AUTO_INGEST_SOURCE_HYDRATION_ENABLED", "1")) !== "0",
      autoIngestSourceHydrationMaxPerRun: readPositiveInt(readValue("FINANCING_RADAR_AUTO_INGEST_SOURCE_HYDRATION_MAX_PER_RUN"), defaults.autoIngestSourceHydrationMaxPerRun),
      autoIngestSourceHydrationMaxPages: readPositiveInt(readValue("FINANCING_RADAR_AUTO_INGEST_SOURCE_HYDRATION_MAX_PAGES"), defaults.autoIngestSourceHydrationMaxPages),
      autoIngestSourceHydrationRetryDelayMs: readPositiveInt(readValue("FINANCING_RADAR_AUTO_INGEST_SOURCE_HYDRATION_RETRY_DELAY_MS"), defaults.autoIngestSourceHydrationRetryDelayMs),
      autoIngestSourceHydrationMaxAttempts: readPositiveInt(readValue("FINANCING_RADAR_AUTO_INGEST_SOURCE_HYDRATION_MAX_ATTEMPTS"), defaults.autoIngestSourceHydrationMaxAttempts),
      autoUpdateExisting: String(readValue("FINANCING_RADAR_AUTO_UPDATE_EXISTING", "1")) !== "0",
      feishuNotifyEnabled: String(readValue("FINANCING_RADAR_FEISHU_NOTIFY_ENABLED", "1")) !== "0",
      itjuziRssEnabled: String(readValue("FINANCING_RADAR_ITJUZI_RSS_ENABLED", "1")) !== "0",
      itjuziRssUrl: readValue("FINANCING_RADAR_ITJUZI_RSS_URL", defaults.itjuziRssUrl),
      subscribedIndustries: parseDelimitedList(readValue("WIKI_SUBSCRIBED_INDUSTRIES")),
      serverBaseUrl: readValue("ENTERPRISE_WIKI_BASE_URL", defaults.serverBaseUrl)
    };
  }

  return { read, readSyncFallback };
}

function createConfigValueReader(env, getRuntimeEnvValue) {
  return (key, fallback = "") => env.get(key) || getRuntimeEnvValue(key) || fallback;
}

function parseDelimitedList(value) {
  return Array.from(new Set(String(value || "")
    .split(/[\n,，、;；]+/)
    .map((item) => item.trim())
    .filter(Boolean))).slice(0, 50);
}

function normalizeAnthropicMessagesUrl(value) {
  const normalized = String(value || "").replace(/\/+$/, "");
  if (!normalized) return "";
  return /\/messages(?:\?.*)?$/.test(normalized) ? normalized : `${normalized}/messages`;
}

module.exports = {
  DEFAULT_AUTO_INGEST_MAX_ATTEMPTS,
  DEFAULT_AUTO_INGEST_RETRY_DELAY_MS,
  createFinancingRadarWorkerConfigReader,
  normalizeAnthropicMessagesUrl,
  parseDelimitedList
};
