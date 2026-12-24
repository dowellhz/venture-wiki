"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  loadPostgresSchemaMigrations
} = require("../storage/postgres/migrations/postgres-schema-migration-registry.js");

test("corpus frontier cursor migration leaves generic app state behind", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202610060001_corpus_frontier_cursors");

  assert.ok(migration);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_corpus_frontier_cursors/);
  assert.match(migration.sql, /FROM wiki_app_state/);
  assert.match(migration.sql, /corpusFrontierCursorV1/);
  assert.match(migration.sql, /ON CONFLICT \(cursor_key\) DO NOTHING/);
});

test("research graph knowledge migration seeds dedicated revisioned state without deleting rollback data", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => (
    item.id === "202610060002_research_graph_knowledge_state"
  ));

  assert.ok(migration);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_research_graph_knowledge_state/);
  assert.match(migration.sql, /revision BIGINT NOT NULL DEFAULT 1 CHECK \(revision > 0\)/);
  assert.match(migration.sql, /FROM wiki_app_state/);
  assert.match(migration.sql, /researchGraphKnowledge/);
  assert.match(migration.sql, /ON CONFLICT \(state_key\) DO NOTHING/);
  assert.doesNotMatch(migration.sql, /DELETE FROM wiki_app_state/);
});

test("auth state migration atomically seeds users and sessions without deleting rollback data", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202610060003_auth_state");

  assert.ok(migration);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_auth_state/);
  assert.match(migration.sql, /users JSONB NOT NULL DEFAULT '\[\]'::jsonb/);
  assert.match(migration.sql, /auth_sessions JSONB NOT NULL DEFAULT '\[\]'::jsonb/);
  assert.match(migration.sql, /LEFT JOIN wiki_app_state users ON users\.key = 'users'/);
  assert.match(migration.sql, /LEFT JOIN wiki_app_state sessions ON sessions\.key = 'authSessions'/);
  assert.match(migration.sql, /ON CONFLICT \(state_key\) DO NOTHING/);
  assert.doesNotMatch(migration.sql, /DELETE FROM wiki_app_state/);
});

test("CN radar state migration preserves metadata and legacy candidate arrays outside app state", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202610060004_financing_radar_state");

  assert.ok(migration);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_financing_radar_state/);
  assert.match(migration.sql, /radar - 'candidates' - 'runs'/);
  assert.match(migration.sql, /INSERT INTO wiki_financing_radar_candidates/);
  assert.match(migration.sql, /INSERT INTO wiki_financing_radar_runs/);
  assert.match(migration.sql, /ON CONFLICT \(candidate_key\) DO NOTHING/);
  assert.match(migration.sql, /ON CONFLICT \(run_key\) DO NOTHING/);
  assert.doesNotMatch(migration.sql, /DELETE FROM wiki_app_state/);
});

test("company directory taxonomy migration seeds its owner table without deleting rollback data", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202610060005_company_directory_taxonomy");

  assert.ok(migration);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_company_directory_taxonomy/);
  assert.match(migration.sql, /FROM wiki_app_state/);
  assert.match(migration.sql, /key = 'companyTaxonomy'/);
  assert.match(migration.sql, /ON CONFLICT \(state_key\) DO NOTHING/);
  assert.doesNotMatch(migration.sql, /DELETE FROM wiki_app_state/);
});

test("lint migration seeds compact state and legacy arrays without deleting rollback data", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === "202610060006_lint_state");

  assert.ok(migration);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_lint_state/);
  assert.match(migration.sql, /lint_config JSONB NOT NULL DEFAULT '\{\}'::jsonb/);
  assert.match(migration.sql, /lint_health JSONB NOT NULL DEFAULT '\{\}'::jsonb/);
  assert.match(migration.sql, /revision BIGINT NOT NULL DEFAULT 1 CHECK \(revision > 0\)/);
  assert.match(migration.sql, /key = 'lintConfig'/);
  assert.match(migration.sql, /key = 'lintHealth'/);
  assert.match(migration.sql, /INSERT INTO wiki_lint_findings/);
  assert.match(migration.sql, /INSERT INTO wiki_lint_executions/);
  assert.match(migration.sql, /INSERT INTO wiki_lint_runs/);
  assert.doesNotMatch(migration.sql, /DELETE FROM wiki_app_state/);
});

test("person duplicate review migration imports legacy runs and decisions into its owner", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => (
    item.id === "202610060007_person_duplicate_review_legacy_state"
  ));

  assert.ok(migration);
  assert.match(migration.sql, /key = 'personDuplicateJudgeWorker'/);
  assert.match(migration.sql, /INSERT INTO wiki_person_duplicate_review_runs/);
  assert.match(migration.sql, /INSERT INTO wiki_person_duplicate_review_items/);
  assert.match(migration.sql, /state->'reviewQueue'/);
  assert.match(migration.sql, /state->'resolvedReviews'/);
  assert.doesNotMatch(migration.sql, /DELETE FROM wiki_app_state/);
});

test("overseas radar migration imports legacy metadata and arrays into its owner", async () => {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => (
    item.id === "202610060008_us_company_radar_legacy_state"
  ));

  assert.ok(migration);
  assert.match(migration.sql, /key = 'usCompanyRadar'/);
  assert.match(migration.sql, /INSERT INTO wiki_us_company_config/);
  assert.match(migration.sql, /INSERT INTO wiki_us_company_radar_candidates/);
  assert.match(migration.sql, /INSERT INTO wiki_us_company_radar_runs/);
  assert.match(migration.sql, /ON CONFLICT \(id\) DO NOTHING/);
  assert.doesNotMatch(migration.sql, /DELETE FROM wiki_app_state/);
});
