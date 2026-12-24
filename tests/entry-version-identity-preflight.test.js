"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEntryVersionApiService
} = require("./helpers/entry-version-api-test-service.js");

function createStore(writes) {
  return {
    readEntryById: async () => null,
    writeEntryRecord: async (entry) => {
      writes.push(entry);
      return { ok: true };
    },
    recordEntryVersionAndUpdatePointer: async ({ entry }) => ({
      ok: true,
      id: `${entry.id}:version_1`,
      versionNo: 1
    })
  };
}

test("manual entity creation writes only after Identity permits create-new", async () => {
  const writes = [];
  const requests = [];
  const service = createEntryVersionApiService({
    postgresWikiStore: createStore(writes),
    resolveEntityBeforeCreate: async (request) => {
      requests.push(request);
      return { ok: true, allowCreate: true, decision: { outcome: "create_new" } };
    }
  });

  const result = await service.createEntry({
    entry: { id: "company_1", title: "星辰科技", type: "公司", companyAliases: ["北京星辰"] }
  });

  assert.equal(result.ok, true);
  assert.equal(writes.length, 1);
  assert.equal(requests[0].entityType, "company");
  assert.deepEqual(requests[0].aliases, ["北京星辰"]);
});

test("manual entity creation returns the retained input when Identity requires review", async () => {
  const writes = [];
  const service = createEntryVersionApiService({
    postgresWikiStore: createStore(writes),
    resolveEntityBeforeCreate: async () => ({
      ok: true,
      allowCreate: false,
      requiresManualReview: true,
      candidates: [{ identityId: "identity_1" }],
      decision: { outcome: "manual_review", reason: "ambiguous company" }
    })
  });

  const result = await service.createEntry({
    entry: { id: "company_1", title: "星辰科技", type: "公司", summary: "保留内容" }
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "IDENTITY_MANUAL_REVIEW_REQUIRED");
  assert.equal(result.contentRetained, true);
  assert.equal(result.retainedEntry.summary, "保留内容");
  assert.equal(writes.length, 0);
});
