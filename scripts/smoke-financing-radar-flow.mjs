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
    candidateLimit: parsePositiveInt(args["candidate-limit"] || args.limit || env.WIKI_SMOKE_RADAR_CANDIDATE_LIMIT, 5),
    runLimit: parsePositiveInt(args["run-limit"] || env.WIKI_SMOKE_RADAR_RUN_LIMIT, 3),
    minCandidates: parseNonNegativeInt(args["min-candidates"] || env.WIKI_SMOKE_RADAR_MIN_CANDIDATES, 1)
  };
}

export function evaluateFinancingRadarStatus(payload = {}, options = {}) {
  const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
  const runs = Array.isArray(payload.runs) ? payload.runs : [];
  const pagination = payload.pagination || {};
  const metrics = payload.metrics || {};
  const totalCandidates = Number(pagination.candidates?.total ?? metrics.totalCandidates ?? candidates.length);
  const minCandidates = options.minCandidates ?? 1;
  const failures = [];

  if (payload.ok !== true) failures.push("financing radar status is not ok");
  if (!Array.isArray(payload.candidates)) failures.push("financing radar candidates must be an array");
  if (!Array.isArray(payload.runs)) failures.push("financing radar runs must be an array");
  if (!payload.config || typeof payload.config !== "object") failures.push("financing radar config is missing");
  if (!payload.schedule || typeof payload.schedule !== "object") failures.push("financing radar schedule is missing");
  if (!payload.pagination?.candidates) failures.push("financing radar candidate pagination is missing");
  if (totalCandidates < minCandidates) failures.push(`financing radar candidate total ${totalCandidates} below ${minCandidates}`);
  for (const candidate of candidates.slice(0, Math.max(1, Math.min(candidates.length, minCandidates)))) {
    if (!String(candidate?.id || "").trim()) failures.push("financing radar candidate id is missing");
    if (!String(candidate?.companyName || candidate?.title || "").trim()) failures.push(`financing radar candidate ${candidate?.id || "(unknown)"} companyName is missing`);
    if (!String(candidate?.status || candidate?.autoIngestStatus || "").trim()) {
      failures.push(`financing radar candidate ${candidate?.id || "(unknown)"} status is missing`);
    }
  }

  return {
    ok: failures.length === 0,
    failures,
    candidateCount: candidates.length,
    totalCandidates,
    runCount: runs.length,
    latestRunId: payload.latestRun?.id || runs[0]?.id || "",
    sampleCandidate: summarizeCandidate(candidates[0])
  };
}

async function main() {
  await loadEnvFile(path.join(repoRoot, ".env"));
  const options = readOptions(process.argv.slice(2), process.env);
  await withApiContext(options, async (context) => {
    if (options.username && options.password) await loginRequest(context, options);
    const params = new URLSearchParams({
      candidateLimit: String(options.candidateLimit),
      runLimit: String(options.runLimit)
    });
    const response = await context.get(`/api/financing-radar/status?${params.toString()}`);
    assertAuthorizedResponse(response, "financing radar status");
    const payload = await response.json().catch(() => null);
    const result = evaluateFinancingRadarStatus(payload || {}, options);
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

function summarizeCandidate(candidate = {}) {
  return {
    id: candidate.id || "",
    companyName: candidate.companyName || candidate.title || "",
    status: candidate.status || "",
    autoIngestStatus: candidate.autoIngestStatus || "",
    entryId: candidate.entryId || candidate.autoIngestEntryId || "",
    sourceUrl: candidate.sourceUrl || candidate.url || ""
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
