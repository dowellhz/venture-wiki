#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import cliOutput from "../shared/cli-output.js";
import runtimeConfig from "../shared/runtime-config.js";

const { writeJson, writeStderr } = cliOutput;
const { getRuntimeEnvValue, loadEnvFile } = runtimeConfig;

export function evaluateOpenDeepResearchProductionReadiness(config = {}, {
  commandAvailable = defaultCommandAvailable
} = {}) {
  const databaseUri = String(config.databaseUri || "").trim();
  const wikiDatabaseUri = String(config.wikiDatabaseUri || "").trim();
  const redisUri = String(config.redisUri || "").trim();
  const checks = [
    requiredSecret("langgraph_license", config.licenseKey),
    requiredSecret("langsmith_api_key", config.langsmithApiKey),
    requiredUri("database_uri", databaseUri, ["postgres:", "postgresql:"]),
    requiredUri("redis_uri", redisUri, ["redis:", "rediss:"]),
    requiredValue("standalone_image", config.standaloneImage),
    {
      code: "dedicated_database",
      ok: Boolean(databaseUri) && databaseIdentity(databaseUri) !== databaseIdentity(wikiDatabaseUri),
      detail: "ODR Agent Server must use a database separate from Enterprise Wiki."
    },
    {
      code: "docker",
      ok: commandAvailable("docker", ["--version"]),
      detail: "Docker is required to run the standalone Agent Server image."
    },
    {
      code: "docker_compose",
      ok: commandAvailable("docker", ["compose", "version"]),
      detail: "Docker Compose is required for the managed API, PostgreSQL, and Redis topology."
    }
  ];
  const failed = checks.filter((check) => !check.ok).map((check) => check.code);
  return {
    ok: failed.length === 0,
    runtimeMode: "standalone",
    failed,
    checks
  };
}

function requiredSecret(code, value) {
  return {
    code,
    ok: Boolean(String(value || "").trim()),
    detail: `${code} must be configured without exposing its value.`
  };
}

function requiredValue(code, value) {
  return {
    code,
    ok: Boolean(String(value || "").trim()),
    detail: `${code} must be configured.`
  };
}

function requiredUri(code, value, protocols) {
  let protocol = "";
  try {
    protocol = new URL(value).protocol;
  } catch {
    protocol = "";
  }
  return {
    code,
    ok: protocols.includes(protocol),
    detail: `${code} must use ${protocols.join(" or ")}.`
  };
}

function databaseIdentity(value) {
  try {
    const url = new URL(String(value || ""));
    return [
      url.hostname.toLowerCase(),
      url.port || "5432",
      url.pathname.replace(/^\/+/, "").toLowerCase()
    ].join(":");
  } catch {
    return "";
  }
}

function defaultCommandAvailable(command, args) {
  const result = spawnSync(command, args, { stdio: "ignore" });
  return !result.error && result.status === 0;
}

async function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  await loadEnvFile(path.join(repoRoot, ".env"));
  const result = evaluateOpenDeepResearchProductionReadiness({
    licenseKey: getRuntimeEnvValue("LANGGRAPH_CLOUD_LICENSE_KEY"),
    langsmithApiKey: getRuntimeEnvValue("LANGSMITH_API_KEY"),
    databaseUri: getRuntimeEnvValue("OPEN_DEEP_RESEARCH_DATABASE_URI"),
    wikiDatabaseUri: getRuntimeEnvValue("DATABASE_URL"),
    redisUri: getRuntimeEnvValue("OPEN_DEEP_RESEARCH_REDIS_URI"),
    standaloneImage: getRuntimeEnvValue("OPEN_DEEP_RESEARCH_STANDALONE_IMAGE")
  });
  writeJson(result);
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
