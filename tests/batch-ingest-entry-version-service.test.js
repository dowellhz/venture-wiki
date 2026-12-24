const assert = require("node:assert/strict");
const test = require("node:test");

const { createBatchIngestEntryVersionService } = require("../ingest/batch-ingest-entry-version-service.js");

test("batch entry version skips missing ids disabled stores and missing entries", async () => {
  assert.equal(await createBatchIngestEntryVersionService().recordBatchEntryVersion({}, {}), null);
  const disabled = createBatchIngestEntryVersionService({
    postgresWikiStore: { isEnabled: () => false }
  });
  assert.equal(await disabled.recordBatchEntryVersion({ entryId: "e1" }), null);
  const missing = createBatchIngestEntryVersionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryById: async () => null,
      recordEntryVersionAndUpdatePointer: async () => ({ ok: true })
    }
  });
  assert.equal(await missing.recordBatchEntryVersion({ entryId: "e1" }), null);
});

test("batch entry version uses repository atomic boundary for updated entries", async () => {
  const calls = [];
  const service = createBatchIngestEntryVersionService({
    postgresWikiStore: { isEnabled: () => true },
    wikiRepositoryV2: {
      entries: {
        getById: async (id) => ({ id }),
        recordVersionAndUpdatePointer: async (payload) => {
          calls.push(payload);
          return { ok: true, id: "v2", versionNo: 2 };
        }
      }
    },
    appendAuditEvent: async (type, detail) => calls.push({ type, detail })
  });
  const version = await service.recordBatchEntryVersion({ entryId: "e1", updatedExisting: true }, { uploader: "tester" });
  assert.equal(version.id, "v2");
  assert.equal(calls[0].reason, "批量入库更新条目");
  assert.equal(calls[0].source, "batch_ingest");
  assert.equal(calls[1].type, "entry.version.recorded");
});

test("batch entry version requires the atomic version pointer boundary", async () => {
  const service = createBatchIngestEntryVersionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryById: async () => ({ id: "e1" }),
      recordEntryVersion: async () => ({ ok: true, id: "v1", versionNo: 1 })
    }
  });
  assert.equal(await service.recordBatchEntryVersion({ entryId: "e1" }, {}), null);
});

test("batch entry version audits record failures without throwing", async () => {
  const audits = [];
  const service = createBatchIngestEntryVersionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryById: async () => ({ id: "e1" }),
      recordEntryVersionAndUpdatePointer: async () => ({ ok: false, error: "version failed" })
    },
    appendAuditEvent: async (type, detail) => {
      audits.push({ type, detail });
      throw new Error("audit offline");
    }
  });
  assert.equal(await service.recordBatchEntryVersion({ entryId: "e1" }, {}), null);
  assert.equal(audits[0].type, "entry.version.record_failed");
  assert.equal(audits[0].detail.reason, "version failed");
});
