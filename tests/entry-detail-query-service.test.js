"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createEntryDetailQueryService } = require("../entry/entry-detail-query-service.js");

test("entry detail query composes bounded sources, processing attempts, and quality", async () => {
  const service = createEntryDetailQueryService({
    readEntryById: async (id) => ({ id, sourceIds: ["source_1"], fieldEvidence: { CEO: [] } }),
    readSourcesByIds: async (ids) => ids.map((id) => ({ id })),
    listSourceProcessingAttempts: async () => [{ id: "attempt_1" }],
    attachEvidenceFieldMappings: (attempts) => attempts.map((attempt) => ({ ...attempt, mapped: true })),
    refreshCompanyNameEvidence: (entry) => ({ ...entry, refreshed: true })
  });

  const result = await service.readDetail({ entryId: "entry_1" }, {
    readLatestQualityDecision: async () => ({ decision: "approved" })
  });

  assert.equal(result.ok, true);
  assert.equal(result.entry.refreshed, true);
  assert.deepEqual(result.sources, [{ id: "source_1" }]);
  assert.deepEqual(result.sourceProcessingAttempts, [{ id: "attempt_1", mapped: true }]);
  assert.deepEqual(result.qualityDecision, { decision: "approved" });
});

test("entry detail query uses a local bundle without inventing a quality decision", async () => {
  const service = createEntryDetailQueryService({
    isPrimaryStoreEnabled: () => false,
    readEntryBundle: async () => ({
      entry: { id: "entry_local", sourceIds: ["source_keep"] },
      state: { sources: [{ id: "source_keep" }, { id: "source_drop" }] }
    })
  });

  const result = await service.readDetail({ entryId: "entry_local" }, {
    readLatestQualityDecision: async () => ({ decision: "must_not_be_used" })
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.sources, [{ id: "source_keep" }]);
  assert.equal(result.qualityDecision, null);
});

test("entry detail query composes draft sources and draft quality", async () => {
  const service = createEntryDetailQueryService({
    readDraftById: async (id) => ({ id, sourceIds: ["source_1"] }),
    readSourcesByIds: async (ids) => ids.map((id) => ({ id }))
  });
  const result = await service.readDraftDetail({ draftId: "draft_1" }, {
    readLatestQualityDecision: async (message) => ({ decision: "blocked", ...message })
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.sources, [{ id: "source_1" }]);
  assert.deepEqual(result.qualityDecision, {
    decision: "blocked", subjectType: "draft", subjectId: "draft_1"
  });
});

test("entry detail retries only the source pool acquisition on temporary saturation", async () => {
  let reads = 0, sources = 0;
  const service = createEntryDetailQueryService({
    readEntryById: async id => { reads++; return { id }; },
    readSourcesByIds: async () => {
      if (++sources === 1) throw Object.assign(new Error("pool"), { postgresFailure: "acquire_timeout" });
      return [{ id: "s" }];
    }
  });
  const result = await service.readDetail({ entryId: "a" });
  assert.equal(reads, 1);
  assert.equal(sources, 2);
  assert.equal(result.sources[0].id, "s");
});
