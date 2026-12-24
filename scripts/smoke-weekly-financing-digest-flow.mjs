#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import runtimeConfig from "../shared/runtime-config.js";
import { loginRequest, withApiContext } from "./smoke-playwright-harness.mjs";

const { writeJson, writeStderr } = cliOutput;
const { loadEnvFile } = runtimeConfig;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function readOptions(argv = [], env = process.env) {
  const args = parseArgs(argv);
  return {
    baseUrl: String(args.url || env.WIKI_SMOKE_URL || "http://127.0.0.1:1234").replace(/\/+$/, ""),
    username: String(args.username || env.WIKI_SMOKE_USERNAME || "admin").trim(),
    password: String(args.password || env.WIKI_SMOKE_PASSWORD || "").trim(),
    limit: parsePositiveInt(args.limit || env.WIKI_SMOKE_WEEKLY_DIGEST_LIMIT, 20),
    minDigests: parseNonNegativeInt(args["min-digests"] || env.WIKI_SMOKE_WEEKLY_MIN_DIGESTS, 1),
    minEvents: parseNonNegativeInt(args["min-events"] || env.WIKI_SMOKE_WEEKLY_MIN_EVENTS, 1)
  };
}

export function evaluateWeeklyFinancingDigestStatus(payload = {}, options = {}) {
  const digests = Array.isArray(payload.digests) ? payload.digests : [];
  const minDigests = options.minDigests ?? 1;
  const minEvents = options.minEvents ?? 1;
  const totalEvents = digests.reduce((sum, digest) => sum + Number(digest?.eventCount || 0), 0);
  const failures = [];

  if (payload.ok !== true) failures.push("weekly financing status is not ok");
  if (!Array.isArray(payload.digests)) failures.push("weekly financing digests must be an array");
  if (digests.length < minDigests) failures.push(`weekly financing digest count ${digests.length} below ${minDigests}`);
  if (totalEvents < minEvents) failures.push(`weekly financing event count ${totalEvents} below ${minEvents}`);
  for (const digest of digests.slice(0, Math.max(1, minDigests))) {
    const digestId = String(digest?.id || "").trim();
    if (!digestId) failures.push("weekly financing digest id is missing");
    if (!String(digest?.from || "").trim() || !String(digest?.to || "").trim()) {
      failures.push(`weekly financing digest ${digestId || "(unknown)"} date window is missing`);
    }
    if (!String(digest?.outputDir || "").trim()) {
      failures.push(`weekly financing digest ${digestId || "(unknown)"} outputDir is missing`);
    }
  }
  if (!Array.isArray(payload.subscriptions)) failures.push("weekly financing subscriptions must be an array");

  return {
    ok: failures.length === 0,
    failures,
    digestCount: digests.length,
    totalEvents,
    sampleDigest: summarizeDigest(digests[0]),
    subscriptionCount: Number(payload.subscriptionCount || 0)
  };
}

async function main() {
  await loadEnvFile(path.join(repoRoot, ".env"));
  const options = readOptions(process.argv.slice(2), process.env);
  await withApiContext(options, async (context) => {
    if (options.username && options.password) await loginRequest(context, options);
    const response = await context.get(`/api/weekly-financing/status?limit=${encodeURIComponent(options.limit)}`);
    assertAuthorizedResponse(response, "weekly financing status");
    const payload = await response.json().catch(() => null);
    const result = evaluateWeeklyFinancingDigestStatus(payload || {}, options);
    writeJson({
      ok: result.ok,
      baseUrl: options.baseUrl,
      sample: result,
      failureDetails: result.ok ? [] : { status: response.status(), payload, result }
    });
    if (!response.ok() || !result.ok) process.exitCode = 1;
  });
}

function assertAuthorizedResponse(response, label = "request") {
  const status = typeof response?.status === "function" ? response.status() : 0;
  if (status !== 401 && status !== 403) return;
  const error = new Error(`${label} requires authentication; set WIKI_SMOKE_PASSWORD or pass --password`);
  error.code = "SMOKE_AUTH_REQUIRED";
  throw error;
}

function summarizeDigest(digest = {}) {
  return {
    id: digest.id || "",
    title: digest.title || "",
    from: digest.from || "",
    to: digest.to || "",
    eventCount: Number(digest.eventCount || 0),
    emailStatus: digest.email?.status || "",
    researchStatus: digest.research?.status || "",
    outputDir: digest.outputDir || ""
  };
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
