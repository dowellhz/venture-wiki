import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import cliOutput from "../shared/cli-output.js";
const { writeStdout } = cliOutput;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

const { loadEnvFile, getModelConfig, getCrawlerRuntimeConfig, getCrawlerConfig, getWebSearchConfig, getRuntimeEnvValue, ensureRuntimeEnvDefault } = require("../shared/runtime-config.js");
const { createWikiLintRuntimeFactory } = require("./wiki-lint-worker-runtime.js");
const { normalizeWikiLintWorkerTiming } = require("../quality/wiki-lint-worker-schedule.js");
const { createWikiLintSchedulerRuntime } = require("../quality/wiki-lint-scheduler-runtime.js");

const DATA_DIR = path.join(ROOT_DIR, "data"), STATE_FILE = path.join(DATA_DIR, "state.json"), AUDIT_FILE = path.join(DATA_DIR, "audit-log.jsonl"), ENV_FILE = path.join(ROOT_DIR, ".env");
const MIN_PARSED_TEXT_LENGTH = 20;
const COMPANY_SUMMARY_SECTION_MAX_LENGTH = 300;

await loadEnvFile(ENV_FILE);
ensureRuntimeEnvDefault("POSTGRES_WIKI_POOL_MAX", getRuntimeEnvValue("WIKI_LINT_WORKER_POSTGRES_POOL_MAX") || "1");
ensureRuntimeEnvDefault("POSTGRES_POOL_CONNECTION_TIMEOUT_MS", getRuntimeEnvValue("WIKI_LINT_WORKER_POSTGRES_CONNECTION_TIMEOUT_MS") || "15000");

const TIMING = normalizeWikiLintWorkerTiming({
  readEnv: getRuntimeEnvValue,
  readPositiveInt: readPositiveIntEnv
});
const REMEDIATE = getRuntimeEnvValue("WIKI_LINT_WORKER_REMEDIATE");
const REMEDIATION_AUTO_APPLY = getRuntimeEnvValue("WIKI_LINT_WORKER_REMEDIATION_AUTO_APPLY");
const REMEDIATION_MAX_PLANS = readPositiveIntEnv("WIKI_LINT_REMEDIATION_MAX_PLANS", 5);

await mkdir(DATA_DIR, { recursive: true });

const getWikiLintRuntime = createWikiLintRuntimeFactory({
  getCrawlerRuntimeConfig,
  rootDir: ROOT_DIR,
  dataDir: DATA_DIR,
  stateFile: STATE_FILE,
  auditFile: AUDIT_FILE,
  minParsedTextLength: MIN_PARSED_TEXT_LENGTH,
  companySummarySectionMaxLength: COMPANY_SUMMARY_SECTION_MAX_LENGTH,
  remediationMaxPlans: REMEDIATION_MAX_PLANS,
  getModelConfig,
  getCrawlerConfig,
  getWebSearchConfig,
  getRuntimeEnvValue,
  readPositiveIntEnv,
  id,
  throwIfAborted,
  isAbortError,
  signalWithTimeout
});
const scheduler = createWikiLintSchedulerRuntime({
  getRuntime: getWikiLintRuntime,
  readConfig: async () => {
    const env = await readEnvFile(ENV_FILE);
    return {
      enabled: String(env.get("WIKI_LINT_WORKER_ENABLED") || getRuntimeEnvValue("WIKI_LINT_WORKER_ENABLED") || "1") !== "0",
      ...TIMING,
      actor: "Wiki 健康清洗后台",
      ...(REMEDIATE ? { remediate: String(REMEDIATE) !== "0" } : {}),
      ...(REMEDIATION_AUTO_APPLY ? { remediationAutoApply: String(REMEDIATION_AUTO_APPLY) === "1" } : {})
    };
  },
  appendAuditEvent: async (...args) => (await getWikiLintRuntime()).stateStore.appendAuditEvent(...args),
  logger: { info: log, error: (message) => log(message) }
});

process.on("SIGINT", stop); process.on("SIGTERM", stop);
await scheduler.start();

async function stop() {
  await scheduler.close();
  log("stopped");
  process.exit(0);
}

function log(message) {
  writeStdout(`[wiki-lint-worker] ${new Date().toISOString()} ${message}`);
}

function id(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function readPositiveIntEnv(name, fallback) {
  const parsed = Number(getRuntimeEnvValue(name));
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function throwIfAborted(signal) {
  signal?.throwIfAborted?.();
}

function isAbortError(error) {
  return error?.name === "AbortError" || /aborted|abort/i.test(error?.message || "");
}

function signalWithTimeout(parentSignal, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (parentSignal) {
    if (parentSignal.aborted) controller.abort();
    else parentSignal.addEventListener("abort", () => controller.abort(), { once: true });
  }
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

async function readEnvFile(filePath) {
  const map = new Map();
  try {
    const { readFile } = await import("node:fs/promises");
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
