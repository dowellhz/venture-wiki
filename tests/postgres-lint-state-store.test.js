"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresLintStateStore,
  writeLintConfigWithClient,
  writeLintHealthWithClient
} = require("../storage/postgres/quality/postgres-lint-state-store.js");

test("lint compact state reads configuration and health from its dedicated owner", async () => {
  const store = createPostgresLintStateStore({
    query: async (sql) => {
      assert.match(sql, /FROM wiki_lint_state/);
      assert.doesNotMatch(sql, /wiki_app_state/);
      return {
        rows: [{
          lint_config: { mode: "trust-ai" },
          lint_health: { score: 97 },
          revision: 4,
          updated_at: "2026-10-06T00:00:00.000Z"
        }]
      };
    }
  });

  assert.deepEqual(await store.readLintCompactState(), {
    lintConfig: { mode: "trust-ai" },
    lintHealth: { score: 97 },
    revision: 4,
    updatedAt: "2026-10-06T00:00:00.000Z"
  });
  assert.deepEqual(await store.readLintConfig(), { mode: "trust-ai" });
});

test("lint configuration and health writers update separate columns and advance revision", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      return { rows: [] };
    }
  };

  await writeLintConfigWithClient(client, { mode: "review-first" });
  await writeLintHealthWithClient(client, { score: 91 });

  assert.match(calls[0].sql, /lint_config = EXCLUDED\.lint_config/);
  assert.doesNotMatch(calls[0].sql, /lint_health = EXCLUDED\.lint_health/);
  assert.match(calls[1].sql, /lint_health = EXCLUDED\.lint_health/);
  assert.doesNotMatch(calls[1].sql, /lint_config = EXCLUDED\.lint_config/);
  assert.match(calls[0].sql, /revision = wiki_lint_state\.revision \+ 1/);
  assert.match(calls[1].sql, /revision = wiki_lint_state\.revision \+ 1/);
  assert.deepEqual(JSON.parse(calls[0].params[0]), { mode: "review-first" });
  assert.deepEqual(JSON.parse(calls[1].params[0]), { score: 91 });
});
