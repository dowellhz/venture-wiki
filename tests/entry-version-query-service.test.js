"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createEntryVersionQueryService } = require("../entry/entry-version-query-service.js");

test("entry version query service lists, reads and compares immutable versions", async () => {
  const version = {
    id: "version_1",
    entryId: "entry_1",
    versionNo: 1,
    snapshot: { title: "旧标题", type: "公司", summary: "旧摘要", sections: {} }
  };
  const service = createEntryVersionQueryService({
    store: {
      listEntryVersions: async () => ({ versions: [version], total: 1 }),
      getEntryVersion: async () => version,
      readEntryById: async () => ({
        id: "entry_1",
        title: "新标题",
        type: "公司",
        summary: "新摘要",
        sections: {},
        currentVersionId: "version_2",
        currentVersionNo: 2
      })
    }
  });

  assert.equal((await service.listEntryVersions("entry_1")).total, 1);
  assert.equal((await service.getEntryVersion("version_1")).version.id, "version_1");
  const compared = await service.compareEntryVersion("version_1");
  assert.equal(compared.ok, true);
  assert.equal(compared.currentVersionNo, 2);
  assert.equal(compared.diff.previousVersionNo, 1);
});

test("entry version query service fails closed without its read store", async () => {
  const service = createEntryVersionQueryService();
  assert.equal((await service.listEntryVersions("entry_1")).ok, false);
  assert.equal((await service.getEntryVersion("version_1")).ok, false);
  assert.equal((await service.compareEntryVersion("version_1")).ok, false);
});

test("entry version query service distinguishes missing versions, repositories and entries", async () => {
  const missingVersion = createEntryVersionQueryService({
    store: { getEntryVersion: async () => null }
  });
  assert.match((await missingVersion.getEntryVersion("missing")).error, /Version not found/);
  assert.match((await missingVersion.compareEntryVersion("missing")).error, /Version not found/);

  const version = { id: "version_1", entryId: "entry_1", versionNo: 1, snapshot: {} };
  const missingRepository = createEntryVersionQueryService({
    store: { getEntryVersion: async () => version }
  });
  assert.match(
    (await missingRepository.compareEntryVersion("version_1")).error,
    /Entry repository not enabled/
  );

  const missingEntry = createEntryVersionQueryService({
    store: {
      getEntryVersion: async () => version,
      readEntryById: async () => null
    }
  });
  assert.match((await missingEntry.compareEntryVersion("version_1")).error, /Entry not found/);
});
