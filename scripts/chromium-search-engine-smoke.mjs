#!/usr/bin/env node

import { pathToFileURL } from "node:url";
import cliOutput from "../shared/cli-output.js";

const { writeJson, writeStderr } = cliOutput;
const DEFAULT_ENGINES = ["bing", "brave", "startpage"];
const DEFAULT_REQUIRED_ENGINES = ["bing"];
export const DEFAULT_CHROMIUM_SEARCH_SMOKE_QUERY = "Anthropic AI company funding";

export async function runChromiumSearchEngineSmoke({
  baseUrl = "http://127.0.0.1:8090",
  query = DEFAULT_CHROMIUM_SEARCH_SMOKE_QUERY,
  language = "en-US",
  engines = DEFAULT_ENGINES,
  requiredEngines = DEFAULT_REQUIRED_ENGINES,
  gate = "all",
  timeoutMs = 25000,
  minResults = 1,
  fetchImpl = globalThis.fetch
} = {}) {
  const samples = [];
  for (const engine of engines) {
    const startedAt = Date.now();
    try {
      const url = new URL("/search", baseUrl);
      url.searchParams.set("q", query);
      url.searchParams.set("language", language);
      url.searchParams.set("categories", "general");
      url.searchParams.set("engines", engine);
      url.searchParams.set("results", "5");
      const response = await fetchImpl(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs)
      });
      const payload = await response.json();
      const resultCount = Array.isArray(payload.results) ? payload.results.length : 0;
      const failures = payload.unresponsive_engines || payload.failures || [];
      const diagnosis = diagnoseSearchSample({
        requestOk: response.ok,
        resultCount,
        failures,
        minResults
      });
      samples.push({
        engine,
        ...diagnosis,
        status: response.status,
        resultCount,
        elapsedMs: Date.now() - startedAt,
        failures,
        error: buildSampleError({
          responseOk: response.ok,
          responseStatus: response.status,
          payloadError: payload.error,
          diagnosis
        })
      });
    } catch (error) {
      samples.push({
        engine,
        ok: false,
        requestOk: false,
        engineExecutionOk: false,
        usefulResultsOk: false,
        failureKind: "request_error",
        status: 0,
        resultCount: 0,
        elapsedMs: Date.now() - startedAt,
        failures: [],
        error: error?.message || String(error)
      });
    }
  }
  const assessment = assessChromiumSearchEngineSamples(samples, {
    engines,
    requiredEngines,
    gate
  });
  return {
    ok: assessment.ok,
    baseUrl,
    query,
    language,
    minResults,
    samples,
    assessment
  };
}

function diagnoseSearchSample({
  requestOk = false,
  resultCount = 0,
  failures = [],
  minResults = 1
} = {}) {
  const normalizedFailures = Array.isArray(failures) ? failures : [];
  const engineExecutionOk = requestOk && normalizedFailures.length === 0;
  const usefulResultsOk = Number(resultCount || 0) >= Number(minResults || 1);
  let failureKind = "";
  if (!requestOk) failureKind = "http_error";
  else if (normalizedFailures.length) failureKind = "upstream_failure";
  else if (!usefulResultsOk) failureKind = "no_usable_results";
  return {
    ok: engineExecutionOk && usefulResultsOk,
    requestOk,
    engineExecutionOk,
    usefulResultsOk,
    failureKind
  };
}

function buildSampleError({
  responseOk = false,
  responseStatus = 0,
  payloadError = "",
  diagnosis = {}
} = {}) {
  if (!responseOk) return String(payloadError || `HTTP ${responseStatus}`);
  if (diagnosis.failureKind === "upstream_failure") {
    return String(payloadError || "search engine reported an upstream failure");
  }
  if (diagnosis.failureKind === "no_usable_results") {
    return "search engine responded but no usable external results survived filtering";
  }
  return "";
}

export function assessChromiumSearchEngineSamples(samples = [], {
  engines = DEFAULT_ENGINES,
  requiredEngines = DEFAULT_REQUIRED_ENGINES,
  gate = "all"
} = {}) {
  const observed = normalizeEngineList(engines);
  const required = normalizeEngineList(requiredEngines);
  const sampleByEngine = new Map((samples || []).map((sample) => [String(sample?.engine || "").trim().toLowerCase(), sample]));
  const requiredSamples = required.map((engine) => sampleByEngine.get(engine) || {
    engine,
    ok: false,
    error: "required engine was not sampled"
  });
  const optional = observed.filter((engine) => !required.includes(engine));
  const failedRequired = requiredSamples.filter((sample) => !sample.ok).map(toFailureSummary);
  const failedOptional = optional.map((engine) => sampleByEngine.get(engine) || {
    engine,
    ok: false,
    error: "optional engine was not sampled"
  }).filter((sample) => !sample.ok).map(toFailureSummary);
  const healthyRequired = requiredSamples.filter((sample) => sample.ok).map((sample) => sample.engine);
  const requiredOk = required.length > 0 && healthyRequired.length > 0;
  const diversityOk = observed.length > 0 && observed.every((engine) => sampleByEngine.get(engine)?.ok === true);
  const normalizedGate = String(gate || "all").trim().toLowerCase() === "required" ? "required" : "all";
  return {
    gate: normalizedGate,
    ok: normalizedGate === "required" ? requiredOk : diversityOk,
    requiredOk,
    diversityOk,
    requiredEngines: required,
    optionalEngines: optional,
    healthyRequired,
    failedRequired,
    failedOptional
  };
}

function parseArgs(argv = [], env = process.env) {
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) values[key] = "1";
    else {
      values[key] = next;
      index += 1;
    }
  }
  const gate = String(values.gate || env.CHROMIUM_SEARCH_SMOKE_GATE || "all").trim().toLowerCase() === "required"
    ? "required"
    : "all";
  const requiredEngines = normalizeEngineList(
    values["required-engines"] || env.CHROMIUM_SEARCH_REQUIRED_ENGINES || DEFAULT_REQUIRED_ENGINES
  );
  const configuredEngines = values.engines || env.CHROMIUM_SEARCH_SMOKE_ENGINES;
  return {
    baseUrl: values.url || env.CHROMIUM_SEARCH_SMOKE_URL || "http://127.0.0.1:8090",
    query: values.query || env.CHROMIUM_SEARCH_SMOKE_QUERY || DEFAULT_CHROMIUM_SEARCH_SMOKE_QUERY,
    language: values.language || env.CHROMIUM_SEARCH_SMOKE_LANGUAGE || "en-US",
    engines: normalizeEngineList(configuredEngines || (gate === "required" ? requiredEngines : DEFAULT_ENGINES)),
    requiredEngines,
    gate,
    timeoutMs: Number.parseInt(values.timeout || env.CHROMIUM_SEARCH_SMOKE_TIMEOUT_MS, 10) || 25000,
    minResults: Number.parseInt(values["min-results"] || env.CHROMIUM_SEARCH_SMOKE_MIN_RESULTS, 10) || 1
  };
}

function normalizeEngineList(value) {
  const values = Array.isArray(value) ? value : String(value || "").split(",");
  return Array.from(new Set(values.map((item) => String(item || "").trim().toLowerCase()).filter(Boolean)));
}

function toFailureSummary(sample = {}) {
  return {
    engine: String(sample.engine || ""),
    status: Number(sample.status || 0),
    requestOk: sample.requestOk === true,
    engineExecutionOk: sample.engineExecutionOk === true,
    usefulResultsOk: sample.usefulResultsOk === true,
    resultCount: Number(sample.resultCount || 0),
    failureKind: String(sample.failureKind || ""),
    failures: Array.isArray(sample.failures) ? sample.failures : [],
    error: String(sample.error || "")
  };
}

async function main() {
  const result = await runChromiumSearchEngineSmoke(parseArgs(process.argv.slice(2)));
  writeJson(result);
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
