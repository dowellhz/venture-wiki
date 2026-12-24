"use strict";

const { withTransaction } = require("../../../shared/unit-of-work.js");

function createPostgresLintStateStore({ query, withClient } = {}) {
  async function readLintCompactState() {
    const result = await query(`
      SELECT lint_config, lint_health, revision, updated_at
      FROM wiki_lint_state
      WHERE state_key = 'default'
      LIMIT 1
    `);
    return normalizeLintCompactState(result?.rows?.[0]);
  }

  async function readLintConfig() {
    return (await readLintCompactState()).lintConfig;
  }

  async function writeLintConfig(lintConfig = {}) {
    const next = normalizeObject(lintConfig);
    await withClient((client) => withTransaction(client, async (tx) => {
      await writeLintConfigWithClient(tx, next);
    }));
    return next;
  }

  return { readLintCompactState, readLintConfig, writeLintConfig };
}

async function readLintCompactStateWithClient(client) {
  const result = await client.query(`
    SELECT lint_config, lint_health, revision, updated_at
    FROM wiki_lint_state
    WHERE state_key = 'default'
    LIMIT 1
  `);
  return normalizeLintCompactState(result?.rows?.[0]);
}

async function writeLintConfigWithClient(client, lintConfig = {}) {
  await client.query(`
    INSERT INTO wiki_lint_state (state_key, lint_config, lint_health, revision, updated_at)
    VALUES ('default', $1::jsonb, '{}'::jsonb, 1, now())
    ON CONFLICT (state_key) DO UPDATE SET
      lint_config = EXCLUDED.lint_config,
      revision = wiki_lint_state.revision + 1,
      updated_at = now()
  `, [JSON.stringify(normalizeObject(lintConfig))]);
}

async function writeLintHealthWithClient(client, lintHealth = {}) {
  await client.query(`
    INSERT INTO wiki_lint_state (state_key, lint_config, lint_health, revision, updated_at)
    VALUES ('default', '{}'::jsonb, $1::jsonb, 1, now())
    ON CONFLICT (state_key) DO UPDATE SET
      lint_health = EXCLUDED.lint_health,
      revision = wiki_lint_state.revision + 1,
      updated_at = now()
  `, [JSON.stringify(normalizeObject(lintHealth))]);
}

async function writeLintCompactStateWithClient(client, state = {}) {
  await client.query(`
    INSERT INTO wiki_lint_state (state_key, lint_config, lint_health, revision, updated_at)
    VALUES ('default', $1::jsonb, $2::jsonb, 1, now())
    ON CONFLICT (state_key) DO UPDATE SET
      lint_config = EXCLUDED.lint_config,
      lint_health = EXCLUDED.lint_health,
      revision = wiki_lint_state.revision + 1,
      updated_at = now()
  `, [
    JSON.stringify(normalizeObject(state.lintConfig)),
    JSON.stringify(normalizeObject(state.lintHealth))
  ]);
}

function normalizeLintCompactState(row = {}) {
  return {
    lintConfig: normalizeObject(row?.lint_config),
    lintHealth: normalizeObject(row?.lint_health),
    revision: Number(row?.revision || 0),
    updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : ""
  };
}

function normalizeObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

module.exports = {
  createPostgresLintStateStore,
  readLintCompactStateWithClient,
  writeLintCompactStateWithClient,
  writeLintConfigWithClient,
  writeLintHealthWithClient
};
