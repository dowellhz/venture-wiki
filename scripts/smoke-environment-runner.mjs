#!/usr/bin/env node

import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";
import cliOutput from "../shared/cli-output.js";
import { bootstrapLocalSmokeFixtures } from "./smoke-local-fixture-service.mjs";

const { writeStderr, writeStdout } = cliOutput;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function runSmokeEnvironment(options = {}, deps = {}) {
  const baseUrl = String(options.baseUrl || "http://127.0.0.1:1234").replace(/\/+$/, "");
  const local = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(baseUrl);
  const probe = deps.probe || probeServer;
  const run = deps.run || spawnProcess;
  let server = null;
  let modelStub = null;
  let tempDataDir = "";
  if (options.isolated) {
    if (!options.databaseUrl) throw new Error("WIKI_SMOKE_DATABASE_URL is required in isolated mode");
    if (options.databaseUrl === options.env?.DATABASE_URL) throw new Error("isolated smoke database must differ from DATABASE_URL");
    tempDataDir = await (deps.createTempDataDir || createTempDataDir)();
    options.env = { ...options.env, DATABASE_URL: options.databaseUrl, WIKI_DATA_DIR: tempDataDir };
    await (deps.bootstrapLocalFixtures || bootstrapLocalSmokeFixtures)({ dataDir: tempDataDir });
  }

  if (options.modelStub) {
    const stubUrl = String(options.modelStubUrl || "http://127.0.0.1:18765").replace(/\/+$/, "");
    modelStub = run("node", ["scripts/smoke-model-stub.mjs"], {
      cwd: repoRoot,
      env: { ...options.env, WIKI_SMOKE_MODEL_STUB_URL: stubUrl },
      detached: false
    });
    await waitUntilReady(stubUrl, probeModelStub, options.startTimeoutMs || 30000);
    options.env = withModelStubProfile(options.env, stubUrl);
  }

  if (!(await probe(baseUrl)) && local) {
    server = run("node", ["server.mjs"], { cwd: repoRoot, env: options.env, detached: false });
    await waitUntilReady(baseUrl, probe, options.startTimeoutMs || 30000);
  } else if (!(await probe(baseUrl))) {
    throw new Error(`smoke target is unavailable: ${baseUrl}`);
  }

  try {
    const result = await waitForExit(run("node", [
      "scripts/smoke-suite-matrix.mjs",
      "--profile", options.profile || "nightly",
      "--run"
    ], { cwd: repoRoot, env: options.env, detached: false }));
    return { ok: result === 0, exitCode: result, startedServer: Boolean(server), baseUrl };
  } finally {
    if (server) server.kill("SIGTERM");
    if (modelStub) modelStub.kill("SIGTERM");
    if (tempDataDir) await (deps.removeTempDataDir || removeTempDataDir)(tempDataDir);
  }
}

export function withModelStubProfile(env = {}, stubUrl = "http://127.0.0.1:18765") {
  const profile = {
    id: "smoke-stub",
    provider: "custom",
    providerLabel: "Smoke Stub",
    baseUrl: `${String(stubUrl).replace(/\/+$/, "")}/v1/chat/completions`,
    model: "smoke-deterministic",
    apiKey: "smoke-stub-key",
    apiFormat: "openai-compatible",
    requiresApiKey: true
  };
  const feishuConnection = {
    id: "smoke-feishu",
    name: "Smoke Feishu",
    enabled: "1",
    verificationToken: "smoke-feishu-token"
  };
  return {
    ...env,
    WIKI_ACTIVE_MODEL_ID: profile.id,
    WIKI_QA_MODEL_ID: profile.id,
    WIKI_MODEL_PROFILES: JSON.stringify([profile]),
    WIKI_FEISHU_CONNECTIONS: JSON.stringify([feishuConnection]),
    WIKI_SMOKE_FEISHU_VERIFICATION_TOKEN: "smoke-feishu-token",
    FEISHU_VERIFICATION_TOKEN: "smoke-feishu-token"
  };
}

function createTempDataDir() {
  return mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-smoke-"));
}

function removeTempDataDir(dataDir) {
  return rm(dataDir, { recursive: true, force: true });
}

async function probeServer(baseUrl) {
  try {
    const response = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(1500) });
    return response.status < 500;
  } catch {
    return false;
  }
}

async function probeModelStub(baseUrl) {
  try {
    const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

async function waitUntilReady(baseUrl, probe, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await probe(baseUrl)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`local smoke server did not become ready within ${timeoutMs}ms`);
}

function spawnProcess(command, args, options) {
  return spawn(command, args, { ...options, stdio: "inherit" });
}

function waitForExit(child) {
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve(Number.isInteger(code) ? code : 1));
  });
}

async function main() {
  const profile = process.argv[2] || "nightly";
  const baseUrl = process.env.WIKI_SMOKE_URL || "http://127.0.0.1:1234";
  const env = {
    ...process.env,
    WIKI_SMOKE_URL: baseUrl,
    WIKI_SMOKE_USERNAME: process.env.WIKI_SMOKE_USERNAME || "admin",
    WIKI_SMOKE_PASSWORD: process.env.WIKI_SMOKE_PASSWORD || ""
  };
  if (!env.WIKI_SMOKE_PASSWORD.trim()) throw new Error("WIKI_SMOKE_PASSWORD is required for the configured smoke target");
  const isolated = process.env.WIKI_SMOKE_ISOLATED === "1";
  const result = await runSmokeEnvironment({
    profile,
    baseUrl,
    env,
    isolated,
    databaseUrl: process.env.WIKI_SMOKE_DATABASE_URL || "",
    modelStub: process.env.WIKI_SMOKE_MODEL_STUB === "1",
    modelStubUrl: process.env.WIKI_SMOKE_MODEL_STUB_URL || "http://127.0.0.1:18765"
  });
  writeStdout(JSON.stringify(result));
  if (!result.ok) process.exitCode = result.exitCode;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exitCode = 1;
  });
}
