"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MIGRATION_SOURCES,
  loadPostgresSchemaMigrations
} = require("../storage/postgres/migrations/postgres-schema-migration-registry.js");
const { DECEMBER_2026 } = require("../storage/postgres/migrations/postgres-schema-migration-sources-202612.js");
const { parseArgs } = require("../scripts/postgres-schema-migrate.js");

test("frozen PostgreSQL baseline sources match their registered checksums", async () => {
  const migrations = await loadPostgresSchemaMigrations();

  assert.deepEqual(migrations.map((item) => item.id), MIGRATION_SOURCES.map((item) => item.id));
  assert.equal(migrations.every((item) => item.sql.trim().length > 0), true);
});

test("radar maintenance indexes cover retained entry bindings and deterministic finding pages", async () => {
  const migration = (await loadPostgresSchemaMigrations()).find(item => item.id === "202611180001_radar_maintenance_lookup_indexes");
  assert.ok(migration);
  assert.match(migration.sql, /ON wiki_financing_radar_candidates \(\(data->>'autoIngestEntryId'\)\)/);
  assert.match(migration.sql, /target_type, \(id COLLATE "C"\)/);
  assert.match(migration.sql, /INCLUDE \(target_id, status\)/);
  assert.doesNotMatch(migration.sql, /DELETE|UPDATE|DROP/);
});

test("token usage total migration seeds a ledger and accumulates inserts without delete coupling", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202607200002_token_usage_totals");

  assert.ok(migration);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_token_usage_totals/);
  assert.match(migration.sql, /LOCK TABLE wiki_audit_events IN SHARE ROW EXCLUSIVE MODE/);
  assert.match(migration.sql, /FROM wiki_audit_events[\s\S]*event_type = 'model\.token_usage'/);
  assert.match(migration.sql, /AFTER INSERT ON wiki_audit_events/);
  assert.doesNotMatch(migration.sql, /AFTER DELETE|BEFORE DELETE/);
});

test("token usage hourly migration persists rolling windows independently from audit retention", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202608070001_token_usage_hourly");

  assert.ok(migration);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_token_usage_hourly/);
  assert.match(migration.sql, /LOCK TABLE wiki_audit_events IN SHARE ROW EXCLUSIVE MODE/);
  assert.match(migration.sql, /date_trunc\('hour', event_at\)/);
  assert.match(migration.sql, /usage_domain/);
  assert.match(migration.sql, /ON CONFLICT \(bucket_start, usage_domain, operation, provider, model\) DO UPDATE/);
  assert.doesNotMatch(migration.sql, /DELETE FROM wiki_token_usage_hourly/);
});

test("batch ingest operation reads have a dedicated recent-activity index", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202607310002_batch_ingest_recent_index");

  assert.ok(migration);
  assert.match(migration.sql, /wiki_batch_ingest_items_updated_batch_idx/);
  assert.match(migration.sql, /updated_at DESC, batch_id/);
});

test("financing radar candidate work migration adds durable lease and checkpoint fields", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202608010001_financing_radar_candidate_work_items");

  assert.ok(migration);
  assert.match(migration.sql, /ADD COLUMN IF NOT EXISTS work_checkpoint JSONB/);
  assert.match(migration.sql, /ADD COLUMN IF NOT EXISTS version BIGINT/);
  assert.match(migration.sql, /ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ/);
  assert.match(migration.sql, /wiki_financing_radar_candidates_work_idx/);
});

test("pipeline checkpoint lease migration fences concurrent high-cost writers", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202608180001_pipeline_checkpoint_leases");

  assert.ok(migration);
  assert.match(migration.sql, /ADD COLUMN IF NOT EXISTS lease_id TEXT/);
  assert.match(migration.sql, /ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ/);
  assert.match(migration.sql, /ADD COLUMN IF NOT EXISTS revision BIGINT/);
  assert.match(migration.sql, /wiki_pipeline_stage_checkpoints_lease_idx/);
});

test("company directory projection migration materializes indexed list fields", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202609010001_company_directory_projection");

  assert.ok(migration);
  assert.match(migration.sql, /ADD COLUMN IF NOT EXISTS company_stage TEXT/);
  assert.match(migration.sql, /ADD COLUMN IF NOT EXISTS sort_key TEXT/);
  assert.match(migration.sql, /ADD COLUMN IF NOT EXISTS list_data JSONB/);
  assert.match(migration.sql, /UPDATE wiki_entry_directory_categories directory/);
  assert.match(migration.sql, /wiki_entry_directory_categories_page_idx/);
  assert.match(migration.sql, /entry_type, sort_key DESC, title, entry_id/);
});

test("overseas directory projection migration avoids list-time company JSON expansion", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202610070001_us_company_directory_projection");

  assert.ok(migration);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_us_company_directory_projections/);
  assert.match(migration.sql, /build_wiki_us_company_directory_data/);
  assert.match(migration.sql, /AFTER INSERT OR UPDATE OF title, status, summary, website, updated_at, created_at, data/);
  assert.match(migration.sql, /updated_at DESC NULLS LAST, title, company_id/);
});

test("financing radar projection migration clears terminal work and repairs update time", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => (
    item.id === "202608010002_financing_radar_work_projection_consistency"
  ));

  assert.ok(migration);
  assert.match(migration.sql, /workflow_outcome IN \('published', 'archived', 'failed'\)/);
  assert.match(migration.sql, /THEN ''/);
  assert.match(migration.sql, /THEN NULL/);
  assert.match(migration.sql, /data #>> '\{workflow,updatedAt\}'/);
  assert.match(migration.sql, /pg_input_is_valid/);
  assert.match(migration.sql, /GREATEST/);
});

test("execution receipt budget identity migration snapshots only unambiguous future bindings", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find(item => item.id === "202610010008_execution_receipt_budget_identity");

  assert.ok(migration);
  assert.match(migration.sql, /CREATE OR REPLACE FUNCTION capture_wiki_job_execution_receipt/);
  assert.match(migration.sql, /CREATE OR REPLACE FUNCTION capture_relation_projection_execution_receipt/);
  assert.match(migration.sql, /LIMIT 2\s+FOR SHARE/g);
  assert.match(migration.sql, /candidate_count <> 1/g);
  assert.match(migration.sql, /candidate_workflow_outcome IS DISTINCT FROM 'published'/g);
  assert.match(migration.sql, /OLD\.projector_key = 'ai_relation_extraction_v1'/);
  assert.match(migration.sql, /OLD\.projector_key IN \('ai_relation_extraction_v1', 'content_connection_planner_v1'\)/);
  assert.doesNotMatch(migration.sql, /UPDATE\s+wiki_job_execution_receipts/i);
});

test("entry deletion identity migration preserves legacy ids and stores company identity", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202609300002_entry_delete_identity_tombstones");

  assert.ok(migration);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_entry_delete_tombstones/);
  assert.match(migration.sql, /entry_identity JSONB NOT NULL/);
  assert.match(migration.sql, /FROM wiki_app_state state/);
  assert.match(migration.sql, /ON CONFLICT \(entry_id\) DO NOTHING/);
});

test("knowledge gap migration creates a deduplicated evidence work queue", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202608010003_knowledge_gap_work_items");

  assert.ok(migration);
  assert.match(migration.sql, /fingerprint TEXT NOT NULL UNIQUE/);
  assert.match(migration.sql, /evidence_requirements JSONB/);
  assert.match(migration.sql, /wiki_knowledge_gap_work_items_queue_idx/);
});

test("web corpus frontier migration preserves candidates, leases and bounded retries", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202608010004_web_corpus_frontier");

  assert.ok(migration);
  assert.match(migration.sql, /frontier_status TEXT NOT NULL DEFAULT 'fetched'/);
  assert.match(migration.sql, /attempt_count INTEGER NOT NULL DEFAULT 0/);
  assert.match(migration.sql, /lease_expires_at TIMESTAMPTZ/);
  assert.match(migration.sql, /wiki_web_page_corpus_frontier_queue_idx/);
});

test("entry presentation migration persists versioned artifact metadata", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202608020001_entry_presentation_artifacts");

  assert.ok(migration);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_entry_presentations/);
  assert.match(migration.sql, /UNIQUE \(entry_id, content_revision, design_version\)/);
  assert.match(migration.sql, /CHECK \(status IN \('queued', 'running', 'ready', 'failed', 'stale'\)\)/);
  assert.match(migration.sql, /plan_path TEXT/);
  assert.match(migration.sql, /pptx_path TEXT/);
  assert.match(migration.sql, /file_sha256 TEXT/);
});

test("financing topic migration persists assessments and frozen report manifests", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202608020002_financing_topic_classification");

  assert.ok(migration);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_financing_topic_assessments/);
  assert.match(migration.sql, /UNIQUE \(event_id, topic, source_revision, taxonomy_version, classifier_version\)/);
  assert.match(migration.sql, /decision IN \('included', 'excluded', 'uncertain'\)/);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_financing_report_manifests/);
  assert.match(migration.sql, /revision TEXT NOT NULL UNIQUE/);
});

test("industry draft consistency migration normalizes statuses and preserves superseded reports", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202608020003_industry_draft_consistency");

  assert.ok(migration);
  assert.match(migration.sql, /SET status = '草稿'/u);
  assert.match(migration.sql, /document_fingerprint/u);
  assert.match(migration.sql, /same_prospectus_pdf_has_multiple_titles/u);
  assert.match(migration.sql, /PARTITION BY title, document_fingerprint/u);
  assert.match(migration.sql, /supersededByDraftId/u);
  assert.match(migration.sql, /SET status = '已退回'/u);
  assert.doesNotMatch(migration.sql, /DELETE FROM wiki_drafts/u);
});

test("PostgreSQL migration CLI is plan-only unless apply is explicit", () => {
  assert.deepEqual(parseArgs([]), { apply: false, verify: false });
  assert.deepEqual(parseArgs(["--apply"]), { apply: true, verify: false });
  assert.deepEqual(parseArgs(["--verify"]), { apply: false, verify: true });
  assert.throws(() => parseArgs(["--apply", "--verify"]), /cannot be used together/);
});

test("search projection migration backfills both corpora and synchronizes all mutations", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find(item => item.id === "202609160001_search_read_projection");
  assert.ok(migration);
  assert.match(migration.sql, /CREATE TABLE wiki_search_documents/);
  assert.match(migration.sql, /AFTER INSERT OR UPDATE OF[\s\S]*OR DELETE ON wiki_entries/);
  assert.match(migration.sql, /OR DELETE ON wiki_us_companies/);
  assert.match(migration.sql, /DELETE FROM wiki_search_documents/);
  assert.match(migration.sql, /FROM wiki_entries;/);
  assert.match(migration.sql, /FROM wiki_us_companies;/);
});

test("December migrations preserve the ordered frozen registry and both reader indexes", async () => {
  const ids = MIGRATION_SOURCES.map(item => item.id);
  assert.deepEqual(ids, [...new Set(ids)].sort());
  assert.deepEqual(MIGRATION_SOURCES.filter(item => item.id.startsWith("202612")), DECEMBER_2026);
  assert.ok(Object.isFrozen(DECEMBER_2026) && DECEMBER_2026.every(Object.isFrozen));
  const reader = (await loadPostgresSchemaMigrations()).find(item => item.id === "202612250002_reader_lookup");
  assert.match(reader.sql, /wiki_search_documents_exact_title_idx/);
  assert.match(reader.sql, /wiki_drafts_reader_created_idx/);
  assert.match(reader.sql, /wiki_drafts_lifecycle_stats/);
});
