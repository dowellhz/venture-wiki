"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresLintStore, mergeLintStateWithClient } = require("../storage/postgres/postgres-lint-store.js");

test("postgres lint scan targets explicit entry ids and linked sources", async () => {
  const calls = [];
  const pool = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (/FROM wiki_entries WHERE id = ANY/.test(sql)) {
        return { rows: [{ data: { id: "entry_1", title: "Fixture", type: "公司", entryRevision: 999 }, content_hash: "entry-hash", revision: "7" }] };
      }
      if (/FROM wiki_sources_core source/.test(sql)) return { rows: [] };
      return { rows: [] };
    }
  };
  const store = createPostgresLintStore({
    getPool: async () => pool,
    ensureSchema: async () => {},
    readAppStateValues: async () => ({}),
    query: pool.query.bind(pool),
    withClient: async () => {},
    writeAppStateValueWithClient: async () => {},
    dateOrNull: (value) => value
  });

  const state = await store.readLintScanState({ entryIds: ["entry_1", "entry_1"] });

  assert.equal(state.entries.length, 1);
  assert.equal(state.entries[0].entryRevision, 7);
  assert.match(calls.find(call => /FROM wiki_entries WHERE id = ANY/.test(call.sql)).sql, /SELECT data, content_hash, revision/);
  assert.equal(state.lintScanPage.entries.total, 1);
  assert.deepEqual(calls.find((call) => /FROM wiki_entries WHERE id = ANY/.test(call.sql)).params, [["entry_1"]]);
  assert.equal(calls.some((call) => /COUNT\(\*\)/.test(call.sql)), false);
});

test("targeted lint merge upserts changed rows without deleting unrelated lint state", async () => {
  const sql = [];
  let writtenHealth = null;
  const client = {
    query: async (statement, params) => {
      sql.push(statement);
      if (statement.includes("INSERT INTO wiki_lint_findings")) return { rows: [{ id: params[0] }] };
      if (/COUNT\(\*\) FILTER/.test(statement)) {
        return { rows: [{ open: 4, error: 1, warn: 2, info: 1, awaiting_review: 3 }] };
      }
      if (/SELECT lint_config, lint_health/.test(statement)) {
        return { rows: [{ lint_config: {}, lint_health: { contentFingerprint: "global-fingerprint" } }] };
      }
      if (/INSERT INTO wiki_lint_state/.test(statement)) {
        writtenHealth = JSON.parse(params[0]);
      }
      return { rows: [] };
    }
  };
  await mergeLintStateWithClient(client, {
    lintFindings: [{ id: "finding_1", targetId: "entry_1", updatedAt: "2026-07-11T00:00:00.000Z" }],
    lintExecutions: [],
    lintRuns: [{ id: "run_1", startedAt: "2026-07-11T00:00:00.000Z" }],
    lintHealth: { score: 99 }
  }, {
    dateOrNull: (value) => value || null
  });

  assert.equal(sql.some((statement) => typeof statement === "string" && /^DELETE FROM wiki_lint/.test(statement.trim())), false);
  assert.ok(sql.some((statement) => typeof statement === "string" && /INSERT INTO wiki_lint_findings/.test(statement)));
  assert.ok(sql.some((statement) => typeof statement === "string" && /INSERT INTO wiki_lint_runs/.test(statement)));
  assert.ok(sql.some((statement) => /INSERT INTO wiki_lint_state/.test(statement)));
  assert.deepEqual(writtenHealth, {
    score: 83,
    contentFingerprint: "global-fingerprint",
    open: 4,
    error: 1,
    warn: 2,
    info: 1,
    awaitingReview: 3
  });
});

test("full lint scan uses only the revision column and never trusts a stale JSON revision", async () => {
  for (const revision of ["8", undefined]) {
    const calls = [];
    const query = async sql => {
      calls.push(sql);
      if (/COUNT\(\*\)/.test(sql)) return { rows: [{ total: 1 }] };
      if (/FROM wiki_entries/.test(sql)) return { rows: [{ data: { id: "e", entryRevision: 999 }, revision }] };
      return { rows: [] };
    };
    const store = createPostgresLintStore({ query, getPool: async () => ({ query }), ensureSchema: async () => {},
      readAppStateValues: async () => ({}) });
    const state = await store.readLintScanState();
    assert.equal(state.entries[0].entryRevision, revision === undefined ? undefined : 8);
    assert.ok(calls.some(sql => /SELECT data, content_hash, revision\s+FROM wiki_entries/.test(sql)));
  }
});
