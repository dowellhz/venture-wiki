#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { readBoundedFile } = require("../shared/bounded-file-reader.js");
const { loadEnvFile } = require("../shared/runtime-config.js");
const { writeStderr, writeStdout } = require("../shared/cli-output.js");
const {
  evaluateRelationPerformance
} = require("../content-relation/relation-performance-acceptance-service.js");

function parseArgs(argv = []) {
  const options = {
    assertReady: false,
    baseUrl: "http://127.0.0.1:1234",
    minimumSamples: 30,
    maximumP95Ms: 1000,
    maximumFailureRate: 0.02,
    operations: []
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--assert-ready") options.assertReady = true;
    if (arg === "--base-url") options.baseUrl = normalizeBaseUrl(argv[index += 1]);
    if (arg === "--minimum-samples") options.minimumSamples = positiveInteger(argv[index += 1], 30);
    if (arg === "--maximum-p95-ms") options.maximumP95Ms = positiveInteger(argv[index += 1], 1000);
    if (arg === "--maximum-failure-rate") options.maximumFailureRate = rate(argv[index += 1], 0.02);
    if (arg === "--operations") options.operations = String(argv[index += 1] || "")
      .split(",").map((item) => item.trim()).filter(Boolean);
  }
  return options;
}

async function runPerformanceAudit({
  options,
  token = "",
  request = fetch,
  output = writeStdout
} = {}) {
  const endpoint = new URL("/api/content-relations/metrics", options.baseUrl);
  if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password
    || (token && !["127.0.0.1", "[::1]", "localhost"].includes(endpoint.hostname))) {
    throw new Error("Internal metrics credentials require a loopback endpoint");
  }
  const response = await request(endpoint.href, {
    redirect: "error",
    headers: token ? { "x-internal-worker-token": token } : {}
  });
  const payload = await response.json();
  if (!response.ok || payload?.ok === false) {
    return {
      ok: false,
      error: payload?.error || `metrics request failed with HTTP ${response.status}`
    };
  }
  const report = evaluateRelationPerformance(payload.metrics, options);
  output(JSON.stringify(report, null, 2));
  if (options.assertReady && !report.ready) {
    return { ...report, ok: false, error: "Content relation performance gates are not ready" };
  }
  return report;
}

async function main() {
  const rootDir = path.resolve(__dirname, "..");
  await loadEnvFile(path.join(rootDir, ".env"));
  const result = await runPerformanceAudit({
    options: parseArgs(process.argv.slice(2)),
    token: await resolveInternalApiToken({ rootDir })
  });
  if (result.ok === false) {
    writeStderr(result.error);
    process.exitCode = 1;
  }
}

async function resolveInternalApiToken({
  rootDir,
  env = process.env,
  readText = async file => (await readBoundedFile(file, 4096)).toString("utf8")
} = {}) {
  const configured = String(env.INTERNAL_API_TOKEN || "").trim();
  if (configured) return configured;
  const tokenFile = String(env.INTERNAL_API_TOKEN_FILE || "").trim()
    || path.join(rootDir, "data", "internal-api-token");
  try {
    const token = String(await readText(tokenFile, "utf8") || "").trim();
    if (!/^[\x21-\x7e]{1,4096}$/.test(token)) return "";
    return token;
  } catch {
    return "";
  }
}

function normalizeBaseUrl(value) {
  return String(value || "http://127.0.0.1:1234").trim().replace(/\/+$/, "");
}

function positiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function rate(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 1 ? number : fallback;
}

if (require.main === module) {
  main().catch((error) => {
    writeStderr(error);
    process.exitCode = 1;
  });
}

module.exports = {
  parseArgs,
  resolveInternalApiToken,
  runPerformanceAudit
};
