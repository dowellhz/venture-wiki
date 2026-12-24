const { lintSourceVersion } = require("../storage/postgres/postgres-lint-source-writer.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const { createPostgresLintApplyTargetWriter } = require("../storage/postgres/postgres-lint-apply-target-writer.js");

test("postgres lint apply target writer commits source target and lint state", async () => {
  const calls = [];
  const writer = createPostgresLintApplyTargetWriter({
    withClient: async (run) => run({ query: async () => ({ rows: [{ data: { id: "src1" } }] }) }),
    upsertSourceWithClient: async (_client, source) => calls.push(["source", source.id]),
    replaceLintStateWithClient: async (_client, lintState) => calls.push(["lint", lintState.lintFindings.length]),
    stableHash: () => "hash",
    dateOrNull: () => null
  });

  const result = await writer.commitLintApplyTarget({
    finding: { targetType: "source", targetId: "src1" },
    expectedSourceVersion: lintSourceVersion({ id: "src1" }),
    state: { sources: [{ id: "src1" }] },
    lintState: { lintFindings: [{ id: "finding1" }] }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(calls, [["source", "src1"], ["lint", 1]]);
});

test("postgres lint apply target writer prepares entry targets before committing", async () => {
  const calls = [];
  const writer = createPostgresLintApplyTargetWriter({
    withClient: async (run) => run({ query: async () => {} }),
    prepareEntryForStorage: async (entry) => ({
      entry: { ...entry, prepared: true },
      industryReport: { entryId: entry.id }
    }),
    upsertEntryWithClient: async (_client, entry) => calls.push(["entry", entry.id, entry.prepared]),
    upsertIndustryReportWithClient: async (_client, report) => calls.push(["report", report.entryId]),
    replaceLintStateWithClient: async () => calls.push(["lint"]),
    stableHash: () => "hash",
    dateOrNull: () => null
  });

  const result = await writer.commitLintApplyTarget({
    finding: { targetType: "entry", targetId: "entry1" },
    state: { entries: [{ id: "entry1" }] },
    lintState: {}
  });

  assert.equal(result.ok, true);
  assert.deepEqual(calls, [["entry", "entry1", true], ["report", "entry1"], ["lint"]]);
});

test("versioned repair rejects stale or deleted entries and never replaces unrelated lint snapshots", async () => {
  for (const current of [null, { revision: 9 }, { revision: 4 }]) {
    let writes = 0;
    let lintWrites = 0;
    const writer = createPostgresLintApplyTargetWriter({ withClient: fn => fn({ query: async sql => {
      if (sql.startsWith("SELECT revision")) return { rows: current ? [{ revision: Number(current.revision) + writes }] : [] };
      return { rows: [] };
    } }), prepareEntryForStorage: async entry => ({ entry }), upsertEntryWithClient: async () => { writes++; },
    replaceLintStateWithClient: async () => { lintWrites++; } });
    const result = await writer.commitLintApplyTarget({ finding: { targetType: "entry", targetId: "e" }, state: { entries: [{ id: "e" }] }, expectedRevision: 4 });
    assert.equal(result.ok, current?.revision === 4);
    assert.equal(writes, current?.revision === 4 ? 1 : 0);
    assert.equal(lintWrites, 0);
    if (result.ok) assert.equal(result.entryRevision, 5);
  }
});
