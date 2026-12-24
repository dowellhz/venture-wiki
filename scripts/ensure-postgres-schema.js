#!/usr/bin/env node
"use strict";

const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const path = require("node:path");
const { createServerPaths } = require("../server/server-paths.js");
const { loadEnvFile, getRuntimeEnvValue } = require("../shared/runtime-config.js");
const { runPostgresSchemaMigration } = require("./postgres-schema-migrate.js");

const CORE_TABLES = [
  "wiki_entries",
  "wiki_drafts",
  "wiki_sources_core",
  "wiki_pipeline_items",
  "wiki_app_state",
  "wiki_weekly_financing_subscriptions",
  "wiki_events",
  "wiki_token_usage_totals"
];

const US_COMPANY_TABLES = [
  "wiki_us_company_radar_candidates",
  "wiki_us_company_radar_runs",
  "wiki_us_company_config",
  "wiki_us_companies",
  "wiki_us_company_sources",
  "wiki_us_company_versions",
  "wiki_investor_entities",
  "wiki_us_company_funding_claims",
  "wiki_us_company_funding_events",
  "wiki_us_company_projections"
];

const CONTENT_RELATION_TABLES = [
  "content_relation_nodes",
  "content_relation_node_aliases",
  "content_relation_assertions",
  "content_relation_evidence",
  "content_relation_candidates",
  "content_relation_projection_runs",
  "content_relation_projection_tasks"
];

const CONTENT_RECOMMENDATION_TABLES = [
  "content_recommendation_generations",
  "content_recommendation_results",
  "content_recommendation_tasks"
];

const VECTOR_TABLES = ["wiki_documents", "wiki_chunks"];

const LEGAL_DOCUMENT_TABLES = [
  "legal_collections",
  "legal_files",
  "legal_documents",
  "legal_chunks",
  "legal_qa_sessions",
  "legal_qa_messages"
];

async function main() {
  const rootDir = path.resolve(__dirname, "..");
  await loadEnvFile(createServerPaths(rootDir).envFile);

  const requirePostgres = String(getRuntimeEnvValue("REQUIRE_POSTGRES_SCHEMA") || "1") !== "0";
  const databaseUrl = getRuntimeEnvValue("DATABASE_URL") || "";
  if (!databaseUrl) {
    const result = { ok: !requirePostgres, skipped: true, reason: "DATABASE_URL is not configured" };
    writeStdout(JSON.stringify(result));
    process.exitCode = requirePostgres ? 1 : 0;
    return;
  }

  const tables = [
    ...CORE_TABLES,
    ...US_COMPANY_TABLES,
    ...CONTENT_RELATION_TABLES,
    ...CONTENT_RECOMMENDATION_TABLES,
    ...VECTOR_TABLES,
    ...LEGAL_DOCUMENT_TABLES
  ];
  const result = await runPostgresSchemaMigration({
    databaseUrl,
    apply: true,
    requiredTables: tables,
    rootDir
  });
  if (!result.ok) {
    writeStderr(JSON.stringify(result));
    process.exitCode = 1;
    return;
  }
  writeStdout(JSON.stringify({
    ok: true,
    tables: result.tables,
    usCompanyTables: US_COMPANY_TABLES.length,
    contentRelationTables: CONTENT_RELATION_TABLES.length,
    vectorTables: VECTOR_TABLES.length,
    legalDocumentTables: LEGAL_DOCUMENT_TABLES.length,
    migrationHead: result.migration.currentHead,
    registryHead: result.migration.registryHead,
    executedMigrations: result.migration.executed?.map((item) => item.id) || []
  }));
}

main().catch((error) => {
  writeStderr(error.stack || error.message || error);
  process.exitCode = 1;
});
