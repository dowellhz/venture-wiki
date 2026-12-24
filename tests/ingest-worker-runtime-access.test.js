const { lintSourceVersion } = require("../storage/postgres/postgres-lint-source-writer.js");
const assert = require("node:assert/strict");
const test = require("node:test");

const { createWorkerLintStateAccess } = require("../scripts/ingest-worker-runtime-access.js");

test("ingest worker exposes targeted postgres lint persistence", async () => {
  const calls = [];
  const access = createWorkerLintStateAccess({
    postgresWikiStore: {
      isEnabled: () => true,
      readLintScanState: async (options) => ({ scan: options }),
      readLintState: async () => ({ lintHealth: { score: 100 } }),
      writeLintState: async (state) => calls.push(["lint", state]),
      writeEntryRecord: async () => assert.fail("unconditional entry write is forbidden"),
      commitLintApplyTarget: async ({ finding, expectedRevision, expectedSourceVersion }) => {
        if (finding.targetType === "source") {
          assert.equal(expectedSourceVersion, lintSourceVersion({ id: "source1" }));
          calls.push(["source", finding.targetId]);
          return { ok: true, sourceVersion: expectedSourceVersion };
        }
        calls.push(["entry", finding.targetId]);
        assert.equal(expectedRevision, 2);
        return { ok: true, entryRevision: 3 };
      },
      writeSourceRecord: async (source) => calls.push(["source", source.id])
    }
  });

  assert.equal(access.requireTargetedRunPersistence, true);
  assert.deepEqual(await access.readLintScanState({ force: true }), { scan: { force: true } });
  assert.deepEqual(await access.readLintApplyState(), { lintHealth: { score: 100 } });
  await access.writeLintState({ lintRuns: [] });
  await access.writeEntryRecord({ id: "entry1", entryRevision: 2 });
  await access.writeSourceRecord({ id: "source1", lintSourceVersion: lintSourceVersion({ id: "source1" }) });
  assert.deepEqual(calls, [
    ["lint", { lintRuns: [] }],
    ["entry", "entry1"],
    ["source", "source1"]
  ]);
});

test("ingest worker keeps local-mode lint fallback available", () => {
  assert.deepEqual(createWorkerLintStateAccess({
    postgresWikiStore: { isEnabled: () => false }
  }), { requireTargetedRunPersistence: false });
});
