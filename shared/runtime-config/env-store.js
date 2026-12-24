const { readFile, writeFile } = require("node:fs/promises");
const {
  COMPANY_PROFILE_V2_ENV_KEYS,
  FINANCING_REPORT_ENV_KEYS,
  STARTUP_SITE_CONFIGS
} = require("./constants.js");

async function loadEnvFile(envFile, options = {}) {
  try {
    const override = options?.override === true;
    const content = await readFile(envFile, "utf-8");
    content.split(/\r?\n/).forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) return;
      const [key, ...valueParts] = trimmed.split("=");
      const value = parseEnvValue(valueParts.join("="));
      if (override) setRuntimeEnvValue(key, value);
      else ensureRuntimeEnvDefault(key, value);
    });
  } catch {
    // Optional in local mode. Environment variables can also be provided by the shell.
  }
}

function getRuntimeEnvValue(name, fallback = undefined) {
  const value = process.env[name];
  return value === undefined ? fallback : value;
}

function getRuntimeEnvNumber(name, fallback = 0) {
  const value = Number(getRuntimeEnvValue(name));
  return Number.isFinite(value) ? value : fallback;
}

function getRuntimeEnvFlag(name, fallback = false) {
  const value = getRuntimeEnvValue(name);
  if (value === undefined || value === "") return Boolean(fallback);
  return value === "1" || String(value).toLowerCase() === "true";
}

function getRuntimeEnvObject() {
  return process.env;
}

function setRuntimeEnvValue(name, value) {
  const key = String(name || "").trim();
  if (!key) return "";
  process.env[key] = String(value ?? "");
  return process.env[key];
}

function deleteRuntimeEnvValue(name) {
  const key = String(name || "").trim();
  if (!key) return false;
  return delete process.env[key];
}

function applyRuntimeEnvValues(env = new Map()) {
  for (const [key, value] of env.entries()) {
    setRuntimeEnvValue(key, value);
  }
}

function ensureRuntimeEnvDefault(name, value) {
  const key = String(name || "").trim();
  if (!key) return "";
  if (!process.env[key]) setRuntimeEnvValue(key, value);
  return process.env[key];
}

async function readEnvMap(envFile) {
  const map = new Map();
  try {
    const content = await readFile(envFile, "utf-8");
    content.split(/\r?\n/).forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) return;
      const [key, ...valueParts] = trimmed.split("=");
      map.set(key.trim(), parseEnvValue(valueParts.join("=").trim()));
    });
  } catch {}
  return map;
}

async function writeEnvMap(envFile, map) {
  const preferred = [
    "WIKI_ACTIVE_MODEL_ID",
    "WIKI_QA_MODEL_ID",
    "WIKI_MODEL_PROFILES",
    "DEEPSEEK_API_KEY",
    "DEEPSEEK_MODEL",
    "DEEPSEEK_BASE_URL",
    "WEB_SEARCH_ENABLED",
    "WEB_SEARCH_PROVIDER",
    "WEB_SEARCH_MODEL",
    "WEB_SEARCH_BASE_URL",
    "WEB_SEARCH_API_KEY",
    "WEB_SEARCH_TOOL",
    "WEB_SEARCH_MAX_USES",
    "OPEN_DEEP_RESEARCH_API_URL",
    "OPEN_DEEP_RESEARCH_ASSISTANT_ID",
    "OPEN_DEEP_RESEARCH_MODEL",
    "OPEN_DEEP_RESEARCH_SEARCH_API",
    "OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT",
    "OPEN_DEEP_RESEARCH_TIMEOUT_MS",
    "RAG_MODEL_INPUT_TIMEOUT_MS",
    "CONTENT_RELATION_CONNECTION_PLANNER_TIMEOUT_MS",
    "INDUSTRY_RESEARCH_AUTO_APPROVE",
    "WIKI_LINT_WORKER_ENABLED",
    "WIKI_LINT_WORKER_INTERVAL_MS",
    "WIKI_SUBSCRIBED_INDUSTRIES",
    ...COMPANY_PROFILE_V2_ENV_KEYS,
    ...FINANCING_REPORT_ENV_KEYS,
    "FINANCING_RADAR_WORKER_ENABLED",
    "FINANCING_RADAR_INTERVAL_MS",
    "FINANCING_RADAR_RUN_AT",
    "FINANCING_RADAR_RUN_ON_START",
    "FINANCING_RADAR_LOOKBACK_DAYS",
    "FINANCING_RADAR_DRAFT_PUBLICATION_MAX_AGE_DAYS",
    "FINANCING_RADAR_MAX_CANDIDATES",
    "FINANCING_RADAR_HISTORY_MAX_CANDIDATES",
    "FINANCING_RADAR_AUTO_INGEST_ENABLED",
    "FINANCING_RADAR_AUTO_INGEST_MAX_PER_RUN",
    "FINANCING_RADAR_AUTO_INGEST_MAX_ATTEMPTS",
    "FINANCING_RADAR_MODEL_BUDGET_MAX_CALLS",
    "FINANCING_RADAR_MODEL_BUDGET_MAX_TOKENS",
    "FINANCING_RADAR_MODEL_BUDGET_DURATION_MS",
    "FINANCING_RADAR_MODEL_OUTPUT_TOKEN_LIMIT",
    "FINANCING_RADAR_AUTO_UPDATE_EXISTING",
    "FINANCING_RADAR_FEISHU_NOTIFY_ENABLED",
    "FINANCING_RADAR_SEARCH_TIMEOUT_MS",
    "SEARCH_ENABLED",
    "STARTUP_SITE_SEARCH_ENABLED",
    ...STARTUP_SITE_CONFIGS.map((site) => site.envKey),
    "CHROMIUM_SEARCH_BASE_URL",
    "CHROMIUM_SEARCH_BING_BASE_URL",
    "CHROMIUM_SEARCH_BRAVE_BASE_URL",
    "CHROMIUM_SEARCH_STARTPAGE_BASE_URL",
    "CHROMIUM_SEARCH_DEFAULT_ENGINES",
    "CHROMIUM_SEARCH_ENGINE_CONFIG",
    "CHROMIUM_SEARCH_DEFAULT_LANGUAGE",
    "CHROMIUM_SEARCH_DEFAULT_CATEGORIES",
    "CHROMIUM_SEARCH_TIMEOUT_MS",
    "CHROMIUM_SEARCH_MAX_ATTEMPTS",
    "CHROMIUM_SEARCH_MAX_RESULTS",
    "FEISHU_ENABLED",
    "FEISHU_APP_ID",
    "FEISHU_APP_SECRET",
    "FEISHU_VERIFICATION_TOKEN",
    "FEISHU_SUBSCRIPTION_MODE",
    "FEISHU_DEFAULT_COMPANY",
    "FEISHU_BASE_URL",
    "WIKI_FEISHU_CONNECTIONS"
  ];
  const keys = [...preferred.filter((key) => map.has(key)), ...Array.from(map.keys()).filter((key) => !preferred.includes(key)).sort()];
  const body = keys.map((key) => key + "=" + quoteEnvValue(map.get(key) || "")).join("\n") + "\n";
  await writeFile(envFile, body, "utf-8");
}

function parseEnvValue(value) {
  const raw = String(value || "").trim();
  if ((raw.startsWith("\"") && raw.endsWith("\"")) || (raw.startsWith("'") && raw.endsWith("'"))) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw.slice(1, -1);
    }
  }
  return raw;
}

function quoteEnvValue(value) {
  const raw = String(value || "");
  if (!raw || /^[A-Za-z0-9_./:@-]+$/.test(raw)) return raw;
  return JSON.stringify(raw);
}

module.exports = {
  applyRuntimeEnvValues,
  deleteRuntimeEnvValue,
  ensureRuntimeEnvDefault,
  getRuntimeEnvFlag,
  getRuntimeEnvNumber,
  getRuntimeEnvObject,
  getRuntimeEnvValue,
  loadEnvFile,
  parseEnvValue,
  quoteEnvValue,
  readEnvMap,
  setRuntimeEnvValue,
  writeEnvMap
};
