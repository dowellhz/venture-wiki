#!/usr/bin/env node
import { withApiContext } from "./smoke-playwright-harness.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import runtimeConfig from "../shared/runtime-config.js";
const { writeJson, writeStderr } = cliOutput;
const { loadEnvFile } = runtimeConfig;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export function readOptions(argv = [], env = process.env) {
  const args = parseArgs(argv);
  return {
    baseUrl: String(args.url || env.WIKI_SMOKE_URL || "http://127.0.0.1:1234").replace(/\/+$/, ""),
    username: String(args.username || env.WIKI_SMOKE_USERNAME || "admin").trim(),
    password: String(args.password || env.WIKI_SMOKE_PASSWORD || "").trim(),
    timeoutMs: parsePositiveInt(args.timeout || env.WIKI_SMOKE_TIMEOUT_MS, 20000),
    minEntries: parseNonNegativeInt(args["min-entries"] || env.WIKI_SMOKE_BOOTSTRAP_MIN_ENTRIES, 1),
    minSources: parseNonNegativeInt(args["min-sources"] || env.WIKI_SMOKE_BOOTSTRAP_MIN_SOURCES, 0),
    minDrafts: parseNonNegativeInt(args["min-drafts"] || env.WIKI_SMOKE_BOOTSTRAP_MIN_DRAFTS, 0),
    checkUnauthenticated: String(args["skip-unauthenticated"] || env.WIKI_SMOKE_BOOTSTRAP_SKIP_UNAUTHENTICATED || "0") !== "1"
  };
}
export async function inspectAuthBootstrap(context, options = {}) {
  const samples = {};
  samples.health = await readJson(context, "GET", "/api/health", options);
  const health = evaluateHealthResponse(samples.health);
  let unauthenticated = { ok: true, failures: [], skipped: true };
  if (options.checkUnauthenticated !== false) {
    samples.unauthenticatedBootstrap = await readJson(context, "GET", "/api/auth/bootstrap", options);
    unauthenticated = evaluateUnauthenticatedBootstrapResponse(samples.unauthenticatedBootstrap);
  }
  if (!options.password) {
    return {
      ok: false,
      failures: ["password is required for auth bootstrap smoke; set WIKI_SMOKE_PASSWORD or pass --password"],
      health,
      unauthenticated,
      login: { ok: false, failures: ["not attempted"] },
      authenticatedBootstrap: { ok: false, failures: ["not attempted"] },
      coreState: { ok: false, failures: ["not attempted"] },
      samples: summarizeSamples(samples)
    };
  }
  samples.login = await readJson(context, "POST", "/api/auth/login", options, {
    username: options.username,
    password: options.password
  });
  const login = evaluateLoginResponse(samples.login, options);
  samples.authenticatedBootstrap = await readJson(context, "GET", "/api/auth/bootstrap", options);
  const authenticatedBootstrap = evaluateAuthenticatedBootstrapResponse(samples.authenticatedBootstrap, options);
  samples.coreState = await readJson(context, "GET", "/api/state/core", options);
  const coreState = evaluateCoreStateResponse(samples.coreState, samples.authenticatedBootstrap, options);
  const checks = [health, unauthenticated, login, authenticatedBootstrap, coreState];
  const failures = checks.flatMap((check) => check.failures || []);
  return {
    ok: failures.length === 0,
    failures,
    health,
    unauthenticated,
    login,
    authenticatedBootstrap,
    coreState,
    samples: summarizeSamples(samples)
  };
}
export function evaluateHealthResponse(sample = {}) {
  const payload = sample.payload || {};
  const failures = [];
  if (sample.status !== 200) failures.push(`health status ${sample.status || "missing"}`);
  if (payload.ok !== true) failures.push("health payload ok is not true");
  if (!String(payload.time || "").trim()) failures.push("health time is missing");
  if (!hasNoStoreCache(sample.headers)) failures.push("health response is not no-store");
  return { ok: failures.length === 0, failures, status: sample.status, time: payload.time || "" };
}
export function evaluateUnauthenticatedBootstrapResponse(sample = {}) {
  const payload = sample.payload || {};
  const failures = [];
  if (sample.status !== 200) failures.push(`unauthenticated bootstrap status ${sample.status || "missing"}`);
  if (payload.ok !== true) failures.push("unauthenticated bootstrap ok is not true");
  if (payload.authenticated !== false) failures.push("unauthenticated bootstrap did not report authenticated=false");
  if (payload.user != null) failures.push("unauthenticated bootstrap returned a user");
  if (payload.state !== undefined) failures.push("unauthenticated bootstrap returned state");
  return { ok: failures.length === 0, failures, status: sample.status };
}
export function evaluateLoginResponse(sample = {}, options = {}) {
  const payload = sample.payload || {};
  const failures = [];
  if (sample.status !== 200) failures.push(`login status ${sample.status || "missing"}`);
  if (payload.ok !== true) failures.push("login payload ok is not true");
  if (normalizeUsername(payload.user?.username) !== normalizeUsername(options.username)) failures.push("login user does not match requested username");
  return { ok: failures.length === 0, failures, status: sample.status, username: payload.user?.username || "" };
}
export function evaluateAuthenticatedBootstrapResponse(sample = {}, options = {}) {
  const payload = sample.payload || {};
  const state = payload.state || {};
  const counts = normalizeCoreCounts(state);
  const failures = [];
  if (sample.status !== 200) failures.push(`authenticated bootstrap status ${sample.status || "missing"}`);
  if (payload.ok !== true) failures.push("authenticated bootstrap ok is not true");
  if (payload.authenticated !== true) failures.push("authenticated bootstrap did not report authenticated=true");
  if (normalizeUsername(payload.user?.username) !== normalizeUsername(options.username)) failures.push("authenticated bootstrap user does not match requested username");
  failures.push(...evaluateCoreStateShape(state, options, "bootstrap state"));
  if (payload.serverInfo?.ok !== true) failures.push("bootstrap serverInfo ok is not true");
  return {
    ok: failures.length === 0,
    failures,
    status: sample.status,
    username: payload.user?.username || "",
    counts,
    serverInfoOk: payload.serverInfo?.ok === true
  };
}
export function evaluateCoreStateResponse(sample = {}, bootstrapSample = {}, options = {}) {
  const state = sample.payload?.state || {};
  const bootstrapState = bootstrapSample.payload?.state || {};
  const counts = normalizeCoreCounts(state);
  const bootstrapCounts = normalizeCoreCounts(bootstrapState);
  const failures = [];
  if (sample.status !== 200) failures.push(`state core status ${sample.status || "missing"}`);
  failures.push(...evaluateCoreStateShape(state, options, "state core"));
  for (const key of ["entries", "drafts", "sources", "pipeline"]) {
    if (Number.isFinite(counts[key]) && Number.isFinite(bootstrapCounts[key]) && counts[key] !== bootstrapCounts[key]) {
      failures.push(`state core ${key} count ${counts[key]} does not match bootstrap ${bootstrapCounts[key]}`);
    }
  }
  return { ok: failures.length === 0, failures, status: sample.status, counts };
}
async function main() {
  await loadEnvFile(path.join(repoRoot, ".env"));
  const options = readOptions(process.argv.slice(2), process.env);
  await withApiContext(options, async (context) => {
    const result = await inspectAuthBootstrap(context, options);
    writeJson({
      ok: result.ok,
      baseUrl: options.baseUrl,
      summary: summarizeResult(result),
      failureDetails: result.ok ? [] : result
    });
    if (!result.ok) process.exitCode = 1;
  });
}
async function readJson(context, method, route, options = {}, data = null) {
  const response = method === "POST"
    ? await context.post(route, { data, timeout: options.timeoutMs })
    : await context.get(route, { timeout: options.timeoutMs });
  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = { parseError: true, textSample: text.slice(0, 240) };
  }
  return {
    route,
    method,
    status: response.status(),
    ok: response.ok(),
    headers: response.headers(),
    payload
  };
}
function summarizeResult(result = {}) {
  return {
    ok: Boolean(result.ok),
    failures: result.failures || [],
    healthTime: result.health?.time || "",
    username: result.authenticatedBootstrap?.username || result.login?.username || "",
    bootstrapCounts: result.authenticatedBootstrap?.counts || {},
    coreCounts: result.coreState?.counts || {}
  };
}
function summarizeSamples(samples = {}) {
  return Object.fromEntries(Object.entries(samples).map(([key, sample]) => [key, {
    method: sample.method,
    route: sample.route,
    status: sample.status,
    ok: sample.ok,
    payloadKeys: Object.keys(sample.payload || {})
  }]));
}
function evaluateCoreStateShape(state = {}, options = {}, label = "state") {
  const counts = normalizeCoreCounts(state);
  const failures = [];
  if (state.__core !== true) failures.push(`${label} is not marked as core state`);
  if (!Array.isArray(state.entries)) failures.push(`${label} entries is not an array`);
  if (!Array.isArray(state.drafts)) failures.push(`${label} drafts is not an array`);
  if (!state.counts || typeof state.counts !== "object") failures.push(`${label} counts is missing`);
  if ((counts.entries || 0) < (options.minEntries || 0)) failures.push(`${label} entries count ${counts.entries || 0} below ${options.minEntries || 0}`);
  if ((counts.sources || 0) < (options.minSources || 0)) failures.push(`${label} sources count ${counts.sources || 0} below ${options.minSources || 0}`);
  if ((counts.drafts || 0) < (options.minDrafts || 0)) failures.push(`${label} drafts count ${counts.drafts || 0} below ${options.minDrafts || 0}`);
  if (Array.isArray(state.entries) && Number.isFinite(counts.entries) && state.entries.length > counts.entries) {
    failures.push(`${label} entries array length exceeds count`);
  }
  if (Array.isArray(state.drafts) && Number.isFinite(counts.drafts) && state.drafts.length > counts.drafts) {
    failures.push(`${label} drafts array length exceeds count`);
  }
  return failures;
}
function normalizeCoreCounts(state = {}) {
  const counts = state?.counts && typeof state.counts === "object" ? state.counts : {};
  return {
    entries: parseCount(counts.entries ?? state.entries?.length),
    drafts: parseCount(counts.drafts ?? state.drafts?.length),
    sources: parseCount(counts.sources),
    pipeline: parseCount(counts.pipeline)
  };
}
function hasNoStoreCache(headers = {}) {
  return /no-store/i.test(String(headers["cache-control"] || ""));
}
function normalizeUsername(value = "") {
  return String(value || "").trim().toLowerCase();
}
function parseCount(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}
function parseArgs(argv = []) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) args[key] = "1";
    else {
      args[key] = next;
      index += 1;
    }
  }
  return args;
}
function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
function parseNonNegativeInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}
const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
