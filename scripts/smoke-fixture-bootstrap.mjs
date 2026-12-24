#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import cliOutput from "../shared/cli-output.js";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { writeJson, writeStderr } = cliOutput;
import { initializeAdmin } from "./init-admin.mjs";
import serverPaths from "../server/server-paths.js";
const {
  createPostgresBootstrapDataAccess
} = require("../storage/data-access/postgres-runtime-data-access.js");
const { loadEnvFile, getRuntimeEnvValue } = require("../shared/runtime-config.js");

export async function bootstrapSmokeFixture(options = {}, { createStore = createPostgresBootstrapDataAccess } = {}) {
  const databaseUrl = String(options.databaseUrl || "");
  if (options.fixtureMode !== true) throw new Error("WIKI_SMOKE_FIXTURE_MODE=1 is required");
  const target = URL.canParse(databaseUrl) ? new URL(databaseUrl) : null;
  if (!target || !["postgres:", "postgresql:"].includes(target.protocol)
    || !["localhost", "127.0.0.1", "[::1]", "postgres"].includes(target.hostname)
    || target.search || target.hash || !/^\/[A-Za-z0-9_]+_smoke$/.test(target.pathname)) {
    throw new Error("smoke fixture bootstrap only accepts a local or CI Postgres URL for a dedicated *_smoke database");
  }
  const username = String(options.username || "admin").trim();
  if (username !== "admin") {
    throw new Error("smoke fixture bootstrap requires the admin username for privileged model-test checks");
  }
  const password = String(options.password || "");
  const store = createStore({ databaseUrl });
  try {
    await initializeAdmin({ store, password });
    await seedFinancingRadarFixture(store);
    return { ok: true, username, users: 1, financingRadarCandidates: 1 };
  } finally {
    await store.close?.();
  }
}

export async function seedFinancingRadarFixture(store, fixture = createFinancingRadarFixture()) {
  const result = await store.writeFinancingRadarScan({
    expectedCandidates: [], candidates: fixture.candidates,
    run: { ...fixture.runs[0], at: fixture.runs[0].startedAt }, lookbackDays: 7
  });
  if (!result?.ok) throw new Error(result?.error || "failed to seed radar fixture");
  return result;
}

export function createFinancingRadarFixture(now = new Date().toISOString()) {
  return {
    config: { enabled: "0", fixture: true },
    schedule: { enabled: "0" },
    candidates: [{
      id: "smoke-radar-candidate",
      companyName: "Smoke Radar Fixture",
      title: "Smoke Radar Fixture",
      status: "archived",
      sourceUrl: "https://example.com/smoke-radar-fixture",
      discoveredAt: now,
      updatedAt: now
    }],
    runs: [{
      id: "smoke-radar-run",
      status: "completed",
      startedAt: now,
      completedAt: now,
      fixture: true
    }]
  };
}

async function main() {
  await loadEnvFile(serverPaths.createServerPaths(rootDir).envFile);
  writeJson(await bootstrapSmokeFixture({
    databaseUrl: getRuntimeEnvValue("WIKI_SMOKE_DATABASE_URL"),
    fixtureMode: getRuntimeEnvValue("WIKI_SMOKE_FIXTURE_MODE") === "1",
    username: getRuntimeEnvValue("WIKI_SMOKE_USERNAME") || "admin",
    password: getRuntimeEnvValue("WIKI_SMOKE_PASSWORD")
  }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exitCode = 1;
  });
}
