#!/usr/bin/env node
"use strict";

const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const path = require("node:path");
const {
  getModelConfig,
  getCrawlerRuntimeConfig, getRuntimeEnvValue,
  getUsCompanyRadarCrawlerConfig,
  loadEnvFile
} = require("../shared/runtime-config.js");
const { verifyDeploymentWriteTarget } = require("./deployment-write-guard.js");
const {
  createPostgresRepairBackfillDataAccess
} = require("../storage/data-access/postgres-runtime-data-access.js");
const {
  rebuildCompany,
  selectTargets
} = require("../us-company/profile-rebuild-service.js");
const {
  buildAiEnhancedCompany,
  buildUsCompanyAiMaterial,
  buildUsCompanyAiSystemPrompt
} = require("../us-company/profile-rebuild-ai.js");
const { createDefaultUsCompanyAiGenerator } = require("../us-company/profile-runtime-composition.js");
const { mergeUsCompanyAiResult, profileStats } = require("../us-company/profile-rebuild-merge.js");
const {
  buildExternalProfileRefreshQueries,
  createUsCompanyProfileSourceRefreshService
} = require("../us-company/profile-source-refresh-service.js");
const {
  createDefaultUsCompanyProfileRefreshSearchPort
} = require("../crawler/us-company-profile-refresh-search-port.js");

function parseArgs(argv = []) {
  const options = {
    execute: false,
    limit: 0,
    ids: [],
    names: [],
    ai: false,
    refreshSources: false,
    expectedCommit: "",
    targetSections: [],
    actor: "scripts/rebuild-us-company-profiles"
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") options.execute = true;
    else if (arg === "--dry-run") options.execute = false;
    else if (arg === "--ai") options.ai = true;
    else if (arg === "--refresh-sources") options.refreshSources = true;
    else if (arg === "--id") options.ids.push(String(argv[++index] || "").trim());
    else if (arg === "--name") options.names.push(String(argv[++index] || "").trim());
    else if (arg === "--expected-commit") options.expectedCommit = String(argv[++index] || "").trim();
    else if (arg === "--target-section") options.targetSections.push(String(argv[++index] || "").replace(/^sections\./, "").trim());
    else if (arg === "--actor") options.actor = String(argv[++index] || "").trim() || options.actor;
    else if (arg === "--limit") options.limit = Math.max(0, Number.parseInt(argv[++index], 10) || 0);
    else if (arg === "--help" || arg === "-h") options.help = true;
  }
  options.ids = options.ids.filter(Boolean);
  options.names = options.names.filter(Boolean);
  options.targetSections = Array.from(new Set(options.targetSections.filter(Boolean)));
  return options;
}

function printHelp() {
  writeStdout([
    "Usage: node scripts/rebuild-us-company-profiles.js [--dry-run] [--execute --expected-commit SHA] [--ai] [--id ID] [--name NAME] [--target-section TITLE] [--limit N]",
    "",
    "Rebuilds US company profile fields inside wiki_us_companies only.",
    "Default mode is --dry-run. Use --execute to write changes. Use --ai to regenerate rich Chinese sections with the copied US AI flow.",
    "Use --refresh-sources to fetch fresh external US sources with direct English Bing before AI generation.",
    "Targeted analysis requires --ai, explicit --id/--name targets, at most two --target-section values, and cannot refresh sources in the same write."
  ].join("\n"));
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  const rootDir = path.resolve(__dirname, "..");
  validateOptions(options, rootDir);
  await loadEnvFile(path.join(rootDir, ".env"));

  if (options.ai) options.aiProfileService = createDefaultUsCompanyAiGenerator({ getModelConfig, readRuntimeEnv: getRuntimeEnvValue });
  if (options.refreshSources) {
    options.sourceRefreshService = createUsCompanyProfileSourceRefreshService({
      searchPort: createDefaultUsCompanyProfileRefreshSearchPort({
        crawlerRuntimeConfig: getCrawlerRuntimeConfig,
        rootDir,
        getConfigValue: getRuntimeEnvValue,
        getModelConfig,
        getRadarCrawlerConfig: getUsCompanyRadarCrawlerConfig
      })
    });
  }
  const store = createPostgresRepairBackfillDataAccess({});
  if (!store.isEnabled()) {
    writeStderr(JSON.stringify({ ok: false, error: "DATABASE_URL is not configured" }));
    process.exitCode = 1;
    return;
  }

  try {
    await store.ensureSchema();
    const targets = await selectTargets(store, options);
    const results = [];
    for (const company of targets) {
      const result = await rebuildCompany(store, company, { ...options, readRuntimeEnv: getRuntimeEnvValue });
      results.push(result);
    }
    const changed = results.filter((item) => item.changed).length;
    writeStdout(JSON.stringify({
      ok: true,
      mode: options.execute ? "execute" : "dry-run",
      total: results.length,
      changed,
      results
    }, null, 2));
  } finally {
    await store.close?.().catch(() => {});
  }
}

function validateOptions(options, rootDir) {
  if (options.targetSections.length > 2) {
    throw new Error("Targeted US company analysis supports at most two sections per run");
  }
  if (options.targetSections.length && !options.ai) {
    throw new Error("--target-section requires --ai");
  }
  if (options.targetSections.length && options.refreshSources) {
    throw new Error("--target-section cannot be combined with --refresh-sources");
  }
  if (options.execute && options.targetSections.length && !options.ids.length && !options.names.length) {
    throw new Error("Targeted execute requires explicit --id or --name targets");
  }
  if (!options.execute) return;
  const guard = verifyDeploymentWriteTarget({ rootDir, expectedCommit: options.expectedCommit });
  if (!guard.ok) throw new Error(guard.error);
}


if (require.main === module) {
  main().catch((error) => {
    writeStderr(error.stack || error.message || error);
    process.exitCode = 1;
  });
}

module.exports = {
  parseArgs,
  profileStats,
  rebuildCompany,
  selectTargets,
  buildAiEnhancedCompany,
  mergeUsCompanyAiResult,
  validateOptions,
  buildUsCompanyAiSystemPrompt,
  buildUsCompanyAiMaterial,
  buildExternalProfileRefreshQueries
};
