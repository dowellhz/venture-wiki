"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { captureLintSnapshot, writeLintSnapshotRows } = require("../storage/postgres/quality/postgres-lint-snapshot-writer.js");
const { pickLintState } = require("../quality/wiki-lint-run-state-service.js");
const { normalizeLintState } = require("../storage/postgres/postgres-lint-utils.js");
const options = { dateOrNull: value => value || null };
const finding = { id: "f", targetId: "e", status: "open", detail: { patch: "old" } };
function fixture(initial = finding) {
  let current = structuredClone(initial);
  const calls = [];
  return { calls, get current() { return current; }, client: { query: async (sql, params) => {
    calls.push({ sql, params });
    if (sql.startsWith("SELECT")) return { rows: current ? [{ data: current }] : [] };
    if (sql.startsWith("UPDATE")) {
      assert.match(sql, /AND data=\$\d+::jsonb RETURNING id/);
      if (JSON.stringify(current) !== params.at(-1)) return { rows: [] };
      current = JSON.parse(params.at(-2));
    } else {
      assert.match(sql, /ON CONFLICT \(id\) DO NOTHING RETURNING id/);
      if (current) return { rows: [] };
      current = JSON.parse(params.at(-1));
    }
    return { rows: [{ id: current.id }] };
  } } };
}
function state(next = { ...finding, status: "resolved" }) {
  return { lintFindings: [next], lintExecutions: [], lintSnapshot: captureLintSnapshot({ lintFindings: [finding] }) };
}
test("lint snapshots are detached from mutable findings and survive adapter normalization", () => {
  const value = state();
  value.lintFindings[0].detail.patch = "new";
  assert.equal(value.lintSnapshot.findings[0].detail.patch, "old");
  assert.equal(normalizeLintState(pickLintState(value)).lintSnapshot, value.lintSnapshot);
  finding.detail.patch = "old";
});
test("fresh scan applies a conditional delta; stale scan cannot overwrite a worker's patch", async () => {
  const fresh = fixture();
  await writeLintSnapshotRows(fresh.client, state(), options);
  assert.equal(fresh.current.status, "resolved");
  for (const current of [{ ...finding, detail: { patch: "worker" } }, null]) {
    const stale = fixture(current);
    await assert.rejects(writeLintSnapshotRows(stale.client, state(), options), { code: "LINT_SNAPSHOT_CONFLICT" });
    assert.deepEqual(stale.current, current);
    assert.equal(stale.calls.some(call => call.sql.startsWith("INSERT")), false);
  }
});
test("omitted and unchanged findings do not delete or rewrite newer state", async () => {
  for (const rows of [[], [finding]]) {
    const stored = fixture({ ...finding, detail: { patch: "worker" } });
    const input = state(); input.lintFindings = rows;
    await writeLintSnapshotRows(stored.client, input, options);
    assert.equal(stored.calls.length, 0);
    assert.equal(stored.current.detail.patch, "worker");
  }
});
test("legacy snapshots only insert absent rows or acknowledge identical results", async () => {
  const input = { lintFindings: [finding] };
  for (const current of [null, finding]) {
    const stored = fixture(current);
    await writeLintSnapshotRows(stored.client, input, options);
    assert.deepEqual(stored.current, finding);
  }
  const stored = fixture({ ...finding, status: "resolved" });
  await assert.rejects(writeLintSnapshotRows(stored.client, input, options), { code: "LINT_SNAPSHOT_CONFLICT" });
  await assert.rejects(writeLintSnapshotRows(stored.client, { ...input, lintSnapshot: {} }, options), { code: "LINT_SNAPSHOT_CONFLICT" });
});
test("execution traces have the same conflict and omission protections", async () => {
  const previous = { id: "x", status: "succeeded", targetId: "e", patch: "saved" };
  const stored = fixture(previous);
  await assert.rejects(writeLintSnapshotRows(stored.client, { lintExecutions: [{ ...previous, patch: "stale" }] }, options), { code: "LINT_SNAPSHOT_CONFLICT" });
  assert.match(stored.calls[0].sql, /wiki_lint_executions/);
  stored.calls.length = 0;
  await writeLintSnapshotRows(stored.client, { lintExecutions: [], lintSnapshot: captureLintSnapshot({ lintExecutions: [previous] }) }, options);
  assert.equal(stored.calls.length, 0);
});
