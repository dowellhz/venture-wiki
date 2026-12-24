"use strict";

import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const { Result } = require("../shared/result.js");
const { withRetry } = require("../shared/retry.js");
const { describeProductionRuntimeUnit } = require("../core/production-runtime-units.js");

export async function checkDeploymentApiReadiness({
  baseUrl,
  attempts = 1,
  delayMs = 0,
  timeoutMs = 5000,
  expectedCommit = "",
  expectedRef = "",
  runtimeUnit = "",
  fetchImpl = fetch,
  sleep
} = {}) {
  const normalizedBaseUrl = String(baseUrl || "").replace(/\/+$/, "");
  if (!normalizedBaseUrl) return Result.fail("deployment readiness check requires baseUrl");
  const run = withRetry(async () => {
    const liveness = await readApiState({
      url: `${normalizedBaseUrl}/api/health`,
      expectedKind: "liveness",
      timeoutMs,
      fetchImpl,
      expectedDeployment: { commit: expectedCommit, ref: expectedRef },
      expectedRuntimeUnit: runtimeUnit
    });
    const readiness = await readApiState({
      url: `${normalizedBaseUrl}/api/ready`,
      expectedKind: "readiness",
      timeoutMs,
      fetchImpl
    });
    return { liveness, readiness };
  }, {
    maxAttempts: attempts,
    baseDelayMs: delayMs,
    backoff: "fixed",
    ...(typeof sleep === "function" ? { sleep } : {})
  });
  try {
    return Result.ok(await run());
  } catch (error) {
    return Result.fail(error);
  }
}

async function readApiState({
  url,
  expectedKind,
  timeoutMs,
  fetchImpl,
  expectedDeployment = {},
  expectedRuntimeUnit = ""
}) {
  const response = await fetchImpl(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(Math.max(1, Number(timeoutMs) || 5000))
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.ok !== true || payload?.kind !== expectedKind) {
    throw new Error(`${expectedKind} check failed with HTTP ${response.status}`);
  }
  const cacheControl = String(response.headers?.get?.("cache-control") || "");
  if (!/\bno-store\b/i.test(cacheControl)) {
    throw new Error(`${expectedKind} response must use Cache-Control: no-store`);
  }
  validateDeploymentIdentity(payload, expectedDeployment);
  validateRuntimeContract(payload, expectedRuntimeUnit);
  return {
    kind: expectedKind,
    mode: String(payload.mode || ""),
    time: String(payload.time || ""),
    deployment: payload.deployment || null,
    runtimeUnit: payload.runtimeUnit || null
  };
}

function validateDeploymentIdentity(payload, expected = {}) {
  const commit = String(expected.commit || "").trim();
  const ref = String(expected.ref || "").trim();
  if (commit && payload?.deployment?.commit !== commit) {
    throw new Error("liveness deployment commit does not match the activated release");
  }
  if (ref && payload?.deployment?.ref !== ref) {
    throw new Error("liveness deployment ref does not match the activated release");
  }
}

function validateRuntimeContract(payload, runtimeUnitName) {
  const name = String(runtimeUnitName || "").trim();
  if (!name) return;
  const expected = describeProductionRuntimeUnit(name);
  if (!expected) throw new Error(`unknown deployment runtime unit: ${name}`);
  if (
    payload?.runtimeUnit?.name !== expected.name
    || payload?.runtimeUnit?.contractVersion !== expected.contractVersion
    || payload?.runtimeUnit?.capabilityVersion !== expected.capabilityVersion
  ) {
    throw new Error(`liveness runtime contract does not match catalog unit ${name}`);
  }
}

function parseArgs(argv = []) {
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = String(argv[index] || "");
    if (!key.startsWith("--")) continue;
    const value = argv[index + 1];
    if (!value || String(value).startsWith("--")) {
      values[key.slice(2)] = "1";
      continue;
    }
    values[key.slice(2)] = value;
    index += 1;
  }
  return values;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = await checkDeploymentApiReadiness({
    baseUrl: args["base-url"],
    attempts: Number(args.attempts || 1),
    delayMs: Number(args["delay-ms"] || 0),
    timeoutMs: Number(args["timeout-ms"] || 5000),
    expectedCommit: args["expected-commit"],
    expectedRef: args["expected-ref"],
    runtimeUnit: args["runtime-unit"]
  });
  if (!result.ok) {
    process.stderr.write(`deployment API readiness failed: ${result.error}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `api liveness: ok ${result.liveness.time}\n`
    + `api readiness: ok ${result.readiness.mode} ${result.readiness.time}\n`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
