import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import cliOutput from "../../shared/cli-output.js";
const { writeStdout } = cliOutput;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "../..");
const require = createRequire(import.meta.url);

const { loadEnvFile, getModelConfig, getRuntimeEnvValue, setRuntimeEnvValue } = require("../../shared/runtime-config.js");
const { createPostgresMaintenanceDataAccess } = require("../../storage/data-access/postgres-runtime-data-access.js");
const { createPersonDuplicateAiJudgeService } = require("../../person/services/person-duplicate-ai-judge-service.js");
const { createPersonDuplicateJudgePipelineService } = require("../../person/services/person-duplicate-judge-pipeline-service.js");
const { createPersonDuplicateMergeService } = require("../../person/services/person-duplicate-merge-service.js");
const { createPersonDuplicateJudgeWorkerService } = require("../../person/services/person-duplicate-judge-worker-service.js");
const { readPersonDuplicateReviewState } = require("../../person/services/person-duplicate-review-repository-adapter.js");

const DATA_DIR = path.join(ROOT_DIR, "data");
const ENV_FILE = path.join(ROOT_DIR, ".env");
const DEFAULT_INTERVAL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_POLL_MS = 10 * 60 * 1000;
const RUN_ONCE = process.argv.includes("--once");

await loadEnvFile(ENV_FILE);
await mkdir(DATA_DIR, { recursive: true });

let stopping = false;
let running = false;
let timer = null;

const postgresWikiStore = createPostgresMaintenanceDataAccess({ appendAuditEvent: async () => {} });
const appendAuditEvent = async (event, detail = {}) => {
  await postgresWikiStore.recordAuditEvent?.({
    at: new Date().toISOString(),
    event,
    ...detail
  }).catch(() => {});
};
const judgeService = createPersonDuplicateAiJudgeService({
  getModelConfig,
  appendAuditEvent,
  timeoutMs: readPositiveInt(getRuntimeEnvValue("DEEPSEEK_PERSON_CLEAN_TIMEOUT_MS"), 30000)
});
const durableJudgeService = createPersonDuplicateJudgePipelineService({
  checkpointStore: postgresWikiStore,
  judgeService,
  getModelConfig
});
const mergeService = createPersonDuplicateMergeService({
  postgresWikiStore,
  appendAuditEvent
});
const workerService = createPersonDuplicateJudgeWorkerService({
  postgresWikiStore,
  judgeService: durableJudgeService,
  mergeService,
  appendAuditEvent
});

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

if (RUN_ONCE) {
  runManualOnce().then(() => stop(0)).catch((error) => {
    reportFailure(error);
    stop(1);
  });
} else {
  schedule();
  log("started");
}

function schedule() {
  const startDelayMs = readPositiveInt(getRuntimeEnvValue("PERSON_DUPLICATE_JUDGE_WORKER_START_DELAY_MS"), 30 * 1000);
  setTimeout(() => runIfDue("startup").catch(reportFailure), startDelayMs).unref?.();
  timer = setInterval(() => runIfDue("interval").catch(reportFailure), readPositiveInt(getRuntimeEnvValue("PERSON_DUPLICATE_JUDGE_WORKER_POLL_MS"), DEFAULT_POLL_MS));
}

async function runManualOnce() {
  const env = await readEnvFile(ENV_FILE);
  refreshProcessEnv(env);
  const config = { ...readWorkerConfig(env), enabled: true, force: true };
  await runOnce("manual", config);
}

async function runIfDue(reason) {
  if (running || stopping) return;
  const env = await readEnvFile(ENV_FILE);
  refreshProcessEnv(env);
  const config = readWorkerConfig(env);
  if (!config.enabled) {
    log(`skip reason=${reason} disabled`);
    return;
  }
  const lastRunState = await readPersonDuplicateReviewState({ store: postgresWikiStore });
  const lastRunAt = Date.parse(lastRunState.lastRunAt || "") || 0;
  if (!config.runOnStart && !lastRunAt && reason === "startup") return;
  if (lastRunAt && Date.now() - lastRunAt < config.intervalMs) return;
  await runOnce(reason, config);
}

async function runOnce(reason, config) {
  if (running || stopping) return null;
  running = true;
  try {
    const payload = await workerService.runOnce(reason, config);
    const summary = payload.summary || {};
    log(`completed reason=${reason} pairs=${payload.candidatePairs || 0} merge=${summary.mergeRecommended || 0} auto=${summary.autoMerged || 0} review=${summary.queuedForReview || 0} separate=${summary.keepSeparate || 0}`);
    return payload;
  } finally {
    running = false;
  }
}

function readWorkerConfig(env = new Map()) {
  return {
    enabled: String(env.get("PERSON_DUPLICATE_JUDGE_WORKER_ENABLED") || getRuntimeEnvValue("PERSON_DUPLICATE_JUDGE_WORKER_ENABLED") || "1") !== "0",
    runOnStart: String(env.get("PERSON_DUPLICATE_JUDGE_WORKER_RUN_ON_START") || getRuntimeEnvValue("PERSON_DUPLICATE_JUDGE_WORKER_RUN_ON_START") || "1") !== "0",
    intervalMs: readPositiveInt(env.get("PERSON_DUPLICATE_JUDGE_WORKER_INTERVAL_MS") || getRuntimeEnvValue("PERSON_DUPLICATE_JUDGE_WORKER_INTERVAL_MS"), DEFAULT_INTERVAL_MS),
    maxPairs: readPositiveInt(env.get("PERSON_DUPLICATE_JUDGE_WORKER_MAX_PAIRS") || getRuntimeEnvValue("PERSON_DUPLICATE_JUDGE_WORKER_MAX_PAIRS"), 50),
    storeResultLimit: readPositiveInt(env.get("PERSON_DUPLICATE_JUDGE_WORKER_STORE_RESULT_LIMIT") || getRuntimeEnvValue("PERSON_DUPLICATE_JUDGE_WORKER_STORE_RESULT_LIMIT"), 100),
    autoApplyEnabled: String(env.get("PERSON_DUPLICATE_JUDGE_WORKER_AUTO_APPLY_ENABLED") || getRuntimeEnvValue("PERSON_DUPLICATE_JUDGE_WORKER_AUTO_APPLY_ENABLED") || "0") === "1",
    autoApplyThreshold: readThreshold(env.get("PERSON_DUPLICATE_JUDGE_WORKER_AUTO_APPLY_THRESHOLD") || getRuntimeEnvValue("PERSON_DUPLICATE_JUDGE_WORKER_AUTO_APPLY_THRESHOLD"), 0.9)
  };
}

function reportFailure(error) {
  const message = error?.message || String(error);
  log(`failed: ${message}`);
  appendAuditEvent("person.duplicate_judge_worker.failure", {
    actor: "person-duplicate-judge-worker",
    reason: message
  }).catch(() => {});
}

function stop(exitCode = 0) {
  stopping = true;
  if (timer) clearInterval(timer);
  postgresWikiStore.close?.().finally(() => {
    log("stopped");
    process.exit(Number.isFinite(exitCode) ? exitCode : 0);
  });
}

function log(message) {
  writeStdout(`[person-duplicate-judge-worker] ${new Date().toISOString()} ${message}`);
}

function readPositiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function readThreshold(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : fallback;
}

async function readEnvFile(filePath) {
  const map = new Map();
  try {
    const content = await readFile(filePath, "utf-8");
    content.split(/\r?\n/).forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) return;
      const [key, ...valueParts] = trimmed.split("=");
      map.set(key.trim(), parseEnvValue(valueParts.join("=").trim()));
    });
  } catch {}
  return map;
}

function refreshProcessEnv(env = new Map()) {
  for (const [key, value] of env.entries()) {
    if (getRuntimeEnvValue(key) !== value) setRuntimeEnvValue(key, value);
  }
}

function parseEnvValue(value) {
  const raw = String(value || "").trim();
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw.slice(1, -1);
    }
  }
  return raw;
}
