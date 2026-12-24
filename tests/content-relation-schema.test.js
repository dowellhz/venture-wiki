"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

test("core Postgres schema includes content relation read model tables and indexes", () => {
  const schema = fs.readFileSync(path.join(__dirname, "..", "sql/postgres-wiki-core.sql"), "utf8");

  assert.match(schema, /CREATE TABLE IF NOT EXISTS content_relation_nodes/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS content_relation_assertions/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS content_relation_evidence/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS content_relation_candidates/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS content_relation_projection_tasks/);
  assert.match(schema, /ALTER TABLE content_relation_candidates/);
  assert.match(schema, /content_relation_assertions_owner_relation_idx/);
  assert.match(schema, /content_relation_projection_tasks_runnable_idx/);
  assert.match(schema, /content_relation_projection_tasks_owner_projector_idx/);
  assert.match(schema, /ADD COLUMN IF NOT EXISTS lifecycle_status TEXT NOT NULL DEFAULT 'active'/);
  assert.match(schema, /content_relation_evidence\(source_id, lifecycle_status\)/);
  assert.doesNotMatch(schema, /DELETE FROM content_relation_/);
});

test("content recommendation schema is introduced by an additive migration", () => {
  const schema = fs.readFileSync(path.join(
    __dirname,
    "..",
    "sql/migrations/202607310001_content_recommendations.sql"
  ), "utf8");

  assert.match(schema, /CREATE TABLE IF NOT EXISTS content_recommendation_generations/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS content_recommendation_results/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS content_recommendation_tasks/);
  assert.match(schema, /content_recommendation_generations_current_idx/);
  assert.match(schema, /content_recommendation_tasks_runnable_idx/);
});

test("destructive relation cleanup stays outside the automatically applied schema", () => {
  const cleanup = fs.readFileSync(path.join(
    __dirname,
    "..",
    "storage/postgres/content-relation/postgres-content-relation-cleanup-repository.js"
  ), "utf8");

  assert.match(cleanup, /DELETE FROM content_relation_assertions/);
  assert.match(cleanup, /financing_radar_candidate/);
  assert.match(cleanup, /DELETE FROM content_relation_projection_runs[\s\S]*entry_source_v1/);
});
