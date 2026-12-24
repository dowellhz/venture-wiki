const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresLintSourceWriter, lintSourceVersion, sourceWithoutLintProjection } = require("../storage/postgres/postgres-lint-source-writer.js");
const { compactLintScanSource } = require("../storage/postgres/postgres-lint-utils.js");
const { createLocalWikiLintStateAdapter } = require("../storage/local/wiki-lint-state-adapter.js");

test("writable lint sources preserve complete text, pages and unknown evidence metadata", () => {
  const raw = { id: "s", parsedText: "正文".repeat(50000), rawMarkdown: "markdown".repeat(9000),
    attachment: { original: "ref", checksum: "abc" }, publicPages: Array.from({ length: 9 }, (_, i) => ({
      url: `https://example.test/${i}`, rawText: "page".repeat(9000), evidence: { fetchedAt: "timestamp" }
    })) };
  const scanned = compactLintScanSource(raw, "database-hash");
  assert.deepEqual(sourceWithoutLintProjection(scanned), raw);
  assert.equal(scanned.lintSourceVersion, lintSourceVersion(raw));
  assert.equal(scanned.lintContentHash, "database-hash");
});

test("source write adopts only a confirmed version and refuses missing or failed saves", async () => {
  const raw = { id: "s", parsedText: "evidence" };
  const before = lintSourceVersion(raw);
  for (const result of [undefined, { ok: false, code: "LINT_SOURCE_INPUT_CONFLICT" }, { ok: true }, { ok: true, sourceVersion: "bad" }]) {
    const source = compactLintScanSource(raw);
    const adapter = createLocalWikiLintStateAdapter({ requireTargetedRunPersistence: true,
      writeSourceRecord: createPostgresLintSourceWriter({ commitLintApplyTarget: async command => {
        assert.equal(command.expectedSourceVersion, before);
        command.state.sources[0].parsedText = "must not mutate observed source";
        return result;
      } }), writeLintState: async () => assert.fail("failed source cannot record lint success") });
    await assert.rejects(adapter.persistLintRunState({ sources: [source] }, {
      entityChanged: true, changedTargets: [{ targetType: "source", targetId: "s" }]
    }), { code: result?.code || "LINT_SOURCE_WRITE_UNCERTAIN" });
    assert.equal(source.parsedText, "evidence");
    assert.equal(source.lintSourceVersion, before);
  }
  const source = compactLintScanSource(raw);
  const next = lintSourceVersion({ ...raw, verified: true });
  await createPostgresLintSourceWriter({ commitLintApplyTarget: async () => ({ ok: true, sourceVersion: next }) })(source);
  assert.equal(source.lintSourceVersion, next);
  await assert.rejects(createPostgresLintSourceWriter()({ id: "s" }), { code: "LINT_SOURCE_VERSION_REQUIRED" });
});
