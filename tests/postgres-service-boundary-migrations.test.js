"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  loadPostgresSchemaMigrations
} = require("../storage/postgres/migrations/postgres-schema-migration-registry.js");

test("workflow runtime migration persists durable delivery and consumer idempotency", async () => {
  const migration = await findMigration("202610050001_workflow_outbox_inbox");
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_outbox_events/);
  assert.match(migration.sql, /CHECK \(status IN \('pending', 'dispatching', 'delivered', 'dead_letter'\)\)/);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_consumer_inbox/);
  assert.match(migration.sql, /PRIMARY KEY \(consumer, event_id, effect_key\)/);
});

test("person duplicate review migration separates immutable runs from review work items", async () => {
  const migration = await findMigration("202610050008_person_duplicate_review_work_items");
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_person_duplicate_review_runs/);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_person_duplicate_review_items/);
  assert.match(migration.sql, /status IN \('pending', 'resolved', 'superseded'\)/);
  assert.match(migration.sql, /resolution_action IN \('', 'merge', 'keep_separate'\)/);
});

test("entry quality migration binds decisions to content and policy revisions", async () => {
  const migration = await findMigration("202610050002_entry_quality_decisions");
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_entry_quality_decisions/);
  assert.match(migration.sql, /UNIQUE \(subject_type, subject_id, content_revision, policy_version, decision_fingerprint\)/);
  assert.match(migration.sql, /outcome IN \('allowed', 'bypassed', 'blocked', 'manual_review_required'\)/);
  assert.match(migration.sql, /WHERE outcome IN \('blocked', 'manual_review_required'\)/);
});

test("entity identity migration separates canonical identities, aliases and decisions", async () => {
  const migration = await findMigration("202610050003_entity_identity");
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_entity_identities/);
  assert.match(migration.sql, /UNIQUE \(entity_type, canonical_key, scope_key\)/);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_entity_aliases/);
  assert.match(migration.sql, /CREATE INDEX IF NOT EXISTS wiki_entity_aliases_lookup_idx/);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_entity_resolution_decisions/);
  assert.match(migration.sql, /subject_revision TEXT NOT NULL/);
  assert.match(migration.sql, /decision_fingerprint TEXT NOT NULL/);
});

test("entity external identifier migration enforces one scoped owner", async () => {
  const migration = await findMigration("202610050004_entity_external_identifiers");
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_entity_external_identifiers/);
  assert.match(migration.sql, /REFERENCES wiki_entity_identities\(identity_id\) ON DELETE CASCADE/);
  assert.match(migration.sql, /UNIQUE \(entity_type, identifier_type, identifier_key, scope_key\)/);
});

test("entity redirect migration keeps one active identity per canonical resource", async () => {
  const migration = await findMigration("202610050005_entity_identity_redirects");
  assert.match(migration.sql, /wiki_entity_identities_active_resource_uniq/);
  assert.match(migration.sql, /WHERE status = 'active'/);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_entity_identity_redirects/);
  assert.match(migration.sql, /UNIQUE \(source_identity_id\)/);
});

test("entity relationship migration separates facts from projection relations", async () => {
  const migration = await findMigration("202610050006_entity_relationships");
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_entity_relationships/);
  assert.match(migration.sql, /subject_identity_id TEXT NOT NULL REFERENCES wiki_entity_identities/);
  assert.match(migration.sql, /wiki_entity_relationships_active_fact_uniq/);
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_entity_relationship_events/);
  assert.match(migration.sql, /UNIQUE \(relationship_id, revision\)/);
});

test("financing report schedule migration persists fenced resumable runs", async () => {
  const migration = await findMigration("202610050007_financing_report_schedule_manifests");
  assert.match(migration.sql, /CREATE TABLE IF NOT EXISTS wiki_financing_report_schedule_manifests/);
  assert.match(migration.sql, /lease_token TEXT NOT NULL/);
  assert.match(migration.sql, /checkpoint JSONB NOT NULL/);
  assert.match(migration.sql, /CHECK \(status IN \('running', 'completed', 'failed'\)\)/);
});

test("legal file index migration persists the embedding revision fence", async () => {
  const migration = await findMigration("202610050009_legal_file_index_revision");
  assert.match(migration.sql, /ALTER TABLE legal_files/);
  assert.match(migration.sql, /index_revision TEXT NOT NULL DEFAULT ''/);
  assert.match(migration.sql, /legal_files_index_revision_idx/);
});

async function findMigration(id) {
  const migrations = await loadPostgresSchemaMigrations();
  const migration = migrations.find((item) => item.id === id);
  assert.ok(migration);
  return migration;
}
