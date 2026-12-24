const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");

const {
  createFinancingRadarWorkerConfigReader,
  normalizeAnthropicMessagesUrl,
  parseDelimitedList
} = require("../radar-company/financing-radar-worker-config.js");
const { createWorkerRunLock } = require("../radar-company/worker-run-lock.js");
const { parseItjuziRssCandidates } = require("../radar-company/financing-candidate-discovery-service.js");

test("financing radar worker config reader maps env with defaults", () => {
  const env = new Map([
    ["FINANCING_RADAR_WORKER_ENABLED", "1"],
    ["FINANCING_RADAR_INTERVAL_MS", "120000"],
    ["FINANCING_RADAR_RUN_AT", "09:30"],
    ["FINANCING_RADAR_LOOKBACK_DAYS", "3"],
    ["FINANCING_RADAR_DRAFT_PUBLICATION_MAX_AGE_DAYS", "7"],
    ["FINANCING_RADAR_AUTO_INGEST_CANDIDATE_WORK_LEASE_MS", "900000"],
    ["FINANCING_RADAR_AUTO_INGEST_REVIEW_RECOVERY_MAX_PER_RUN", "4"],
    ["FINANCING_RADAR_AUTO_INGEST_NAME_CORRECTION_ENABLED", "0"],
    ["FINANCING_RADAR_AUTO_INGEST_NAME_CORRECTION_MAX_PER_RUN", "2"],
    ["FINANCING_RADAR_IDENTITY_RESOLUTION_MAX_ATTEMPTS", "4"],
    ["FINANCING_RADAR_IDENTITY_RESOLUTION_RETRY_DELAY_MS", "7200000"],
    ["WEB_SEARCH_PROVIDER", "deepseek"],
    ["WEB_SEARCH_BASE_URL", "https://api.example.com/anthropic/v1"],
    ["DEEPSEEK_API_KEY", "deepseek-key"],
    ["WIKI_SUBSCRIBED_INDUSTRIES", "AI，机器人;AI"]
  ]);
  const reader = createFinancingRadarWorkerConfigReader({
    getRuntimeEnvValue: () => "",
    defaults: { serverBaseUrl: "http://local", itjuziRssUrl: "https://rss.example.com/feed.xml" }
  });

  const config = reader.read(env);

  assert.equal(config.enabled, true);
  assert.equal(config.intervalMs, 120000);
  assert.equal(config.runAt, "09:30");
  assert.equal(config.lookbackDays, 3);
  assert.equal(config.draftPublicationMaxAgeDays, 7);
  assert.equal(config.autoIngestCandidateWorkLeaseMs, 900000);
  assert.equal(config.autoIngestReviewRecoveryMaxPerRun, 4);
  assert.equal(config.autoIngestMaxAttempts, 2);
  assert.equal(config.autoIngestRetryDelayMs, 30 * 60 * 1000);
  assert.equal(config.autoIngestQueueStaleMs, 30 * 60 * 1000);
  assert.equal(config.autoIngestNameCorrectionEnabled, false);
  assert.equal(config.autoIngestNameCorrectionMaxPerRun, 2);
  assert.equal(config.identityResolutionMaxAttempts, 4);
  assert.equal(config.identityResolutionRetryDelayMs, 7200000);
  assert.equal(config.extractionApiKey, "deepseek-key");
  assert.equal(config.extractionBaseUrl, "https://api.example.com/anthropic/v1/messages");
  assert.equal(config.aiSemanticNormalizationEnabled, true);
  assert.equal(config.aiSemanticNormalizationMaxPerRun, 8);
  assert.deepEqual(config.subscribedIndustries, ["AI", "机器人"]);
  assert.equal(config.serverBaseUrl, "http://local");
});

test("financing radar worker config helpers normalize lists and message urls", () => {
  assert.deepEqual(parseDelimitedList("AI,机器人，具身智能;AI"), ["AI", "机器人", "具身智能"]);
  assert.equal(normalizeAnthropicMessagesUrl("https://api.example.com/v1"), "https://api.example.com/v1/messages");
  assert.equal(normalizeAnthropicMessagesUrl("https://api.example.com/v1/messages"), "https://api.example.com/v1/messages");
});

test("worker run lock cleans stale lock and records audit", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "radar-lock-"));
  const lockFile = path.join(dir, "worker.lock");
  const events = [];
  await writeFile(lockFile, JSON.stringify({
    pid: 999999999,
    reason: "old",
    at: "2020-01-01T00:00:00.000Z"
  }), "utf-8");
  const runLock = createWorkerRunLock({
    lockFile,
    staleMs: 1,
    appendAuditEvent: async (type, detail) => events.push({ type, detail }),
    log: () => {},
    processId: 12345
  });

  const release = await runLock.acquire("test");
  assert.equal(typeof release, "function");
  await release();
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "financing.radar.lock.cleaned");
  await rm(dir, { recursive: true, force: true });
});

test("itjuzi rss candidates parse credible financing item", () => {
  const today = new Date().toISOString().slice(0, 10);
  const xml = `
    <rss><channel><item>
      <title><![CDATA[星河智能完成数千万元A轮融资]]></title>
      <link>https://example.com/news/1</link>
      <description><![CDATA[星河智能是一家机器人公司，本轮融资由示例创投领投，将用于产品研发。]]></description>
      <pubDate>${today}</pubDate>
    </item></channel></rss>
  `;

  const candidates = parseItjuziRssCandidates(xml, 10, "https://rss.example.com", {
    id: () => "candidate_1"
  });

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].id, "candidate_1");
  assert.equal(candidates[0].companyName, "星河智能");
  assert.equal(candidates[0].round, "A轮");
  assert.equal(candidates[0].sourceUrl, "https://example.com/news/1");
});
