const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresLintEntryWriter } = require("../storage/postgres/postgres-lint-entry-writer.js");
const { createLocalWikiLintStateAdapter } = require("../storage/local/wiki-lint-state-adapter.js");

test("lint entry persistence carries the observed revision and advances only after a confirmed save", async () => {
  const entry = { id: "e", entryRevision: 4, summary: "repair", sourceIds: ["s"] };
  const write = createPostgresLintEntryWriter({ commitLintApplyTarget: async command => {
    assert.equal(command.expectedRevision, 4);
    assert.deepEqual(command.finding, { targetType: "entry", targetId: "e" });
    assert.deepEqual(command.state.entries[0], entry);
    command.state.entries[0].summary = "isolated";
    assert.equal(entry.summary, "repair");
    assert.equal(entry.entryRevision, 4);
    return { ok: true, entryRevision: 5 };
  } });
  assert.equal((await write(entry)).ok, true);
  assert.equal(entry.entryRevision, 5);
});

test("failed, missing and malformed acknowledgments stop lint metadata persistence and preserve revision", async () => {
  for (const result of [undefined, { ok: false, code: "LINT_REPAIR_INPUT_CONFLICT", error: "concurrent edit" },
    { ok: true }, { ok: true, entryRevision: 4 }, { ok: true, entryRevision: "5" }]) {
    const entry = { id: "e", entryRevision: 4, summary: "repair" };
    const adapter = createLocalWikiLintStateAdapter({ requireTargetedRunPersistence: true,
      writeEntryRecord: createPostgresLintEntryWriter({ commitLintApplyTarget: async () => result }),
      writeLintState: async () => assert.fail("failed entry must not be recorded as a successful lint run"),
      writeState: async () => assert.fail("must not fall back to whole-state write") });
    await assert.rejects(adapter.persistLintRunState({ entries: [entry], lintFindings: [{ status: "resolved" }] }, {
      entityChanged: true, changedTargets: [{ targetType: "entry", targetId: "e" }]
    }), error => error.code === (result?.code || "LINT_REPAIR_WRITE_UNCERTAIN"));
    assert.equal(entry.entryRevision, 4);
  }
});

test("unversioned lint input and unavailable conditional storage cannot use a legacy writer", async () => {
  const writer = createPostgresLintEntryWriter({ commitLintApplyTarget: async () => assert.fail("missing revision") });
  for (const entry of [undefined, { id: "e" }, { id: "e", entryRevision: "2" }, { id: "e", entryRevision: -1 }]) {
    await assert.rejects(writer(entry), { code: "LINT_REPAIR_VERSION_REQUIRED" });
  }
  await assert.rejects(createPostgresLintEntryWriter()({ id: "e", entryRevision: 0 }), { code: "LINT_REPAIR_VERSION_REQUIRED" });
});
