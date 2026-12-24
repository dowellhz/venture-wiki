"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresClassificationHistoryStore } = require("../storage/postgres/company/postgres-classification-history-store.js");
const { planClassificationHistory } = require("../company/company-directory-classification-history-plan.js");

test("classification adoption is previewed, fingerprint-guarded, idempotent and never rewrites jobs", async () => {
  let marker = {};
  const job = { id: "root", type: "company-directory-classification", status: "failed", version: 1,
    payload: { entryId: "e", sourceSignature: "s", attempt: 1, retryLimit: 3, retryDeadline: "2026-09-30" } };
  const calls = [];
  const tx = { query: async (sql, args) => {
    calls.push(sql);
    if (sql.includes("SELECT * FROM wiki_jobs")) return { rows: [job] };
    if (sql.includes("SELECT value")) return { rows: [{ value: marker }] };
    if (sql.startsWith("UPDATE wiki_app_state")) marker = JSON.parse(args[1]);
    return { rows: [] };
  } };
  const store = createPostgresClassificationHistoryStore({ withClient: fn => fn(tx), mapJobRow: row => row });
  const input = { entryId: "e", sourceSignature: "s" };
  const options = { planMigration: planClassificationHistory };
  const preview = await store.inspectClassificationHistory(input, options);
  assert.equal(calls.length, 1);
  assert.deepEqual(marker, {});
  const apply = () => store.migrateClassificationHistory(input, { ...options, expectedFingerprint: preview.fingerprint });
  job.version++;
  assert.equal((await apply()).code, "CLASSIFICATION_HISTORY_MIGRATION_CONFLICT");
  assert.equal(calls.at(-1), "ROLLBACK");
  job.version--;
  assert.equal((await apply()).migrated, true);
  assert.equal((await apply()).duplicate, true);
  assert.equal(marker.migration.newAllowance, 0);
  assert.equal(calls.some(sql => /(?:UPDATE|INSERT INTO) wiki_jobs/.test(sql)), false);
});
