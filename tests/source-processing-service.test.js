"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createSourceProcessingService } = require("../source-processing/source-processing-service.js");
const { attachEvidenceFieldMappings } = require("../source-processing/source-processing-state.js");

test("source processing service normalizes and records attempts", async () => {
  const saved = [];
  const service = createSourceProcessingService({
    repository: {
      recordSourceProcessingAttempts: async (attempts) => {
        saved.push(...attempts);
        return { ok: true, recorded: attempts.length };
      }
    },
    id: () => "attempt_1",
    now: () => "2026-07-18T00:00:00.000Z"
  });

  const result = await service.recordAttempts(
    { ownerType: "us_company", ownerId: "us_1" },
    [{
      url: "https://example.com/news",
      status: "accepted",
      fieldMappings: [{ field: "ceo", label: "CEO" }, { field: "ceo", label: "CEO" }],
      lineage: { originalUrl: "https://example.com/news", translatedFrom: "https://example.com/news", language: "en" }
    }]
  );

  assert.equal(result.ok, true);
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0], {
    id: "attempt_1",
    ownerType: "us_company",
    ownerId: "us_1",
    sourceId: "",
    url: "https://example.com/news",
    status: "accepted",
    fetchStatus: "fetched",
    evaluationStatus: "supporting",
    adoptionStatus: "adopted",
    fieldMappings: [{ field: "ceo", label: "CEO" }],
    lineage: {
      originalUrl: "https://example.com/news",
      translatedFrom: "https://example.com/news",
      language: "en"
    },
    error: "",
    retryOf: "",
    attemptNo: 1,
    createdAt: "2026-07-18T00:00:00.000Z",
    updatedAt: "2026-07-18T00:00:00.000Z"
  });
});

test("source processing service lists attempts by owner with a bounded limit", async () => {
  let query;
  const service = createSourceProcessingService({
    repository: {
      listSourceProcessingAttempts: async (value) => {
        query = value;
        return [{ id: "attempt_1" }];
      }
    }
  });

  const result = await service.listAttempts({ ownerType: "entry", ownerId: "entry_1" }, { limit: 999 });

  assert.equal(result.ok, true);
  assert.deepEqual(result.attempts, [{ id: "attempt_1" }]);
  assert.deepEqual(query, { ownerType: "entry", ownerId: "entry_1", limit: 100 });
});

test("source processing service converts repository exceptions to Result failures", async () => {
  const service = createSourceProcessingService({
    repository: {
      listSourceProcessingAttempts: async () => {
        throw new Error("database unavailable");
      }
    }
  });

  const result = await service.listAttempts({ ownerType: "entry", ownerId: "entry_1" });

  assert.equal(result.ok, false);
  assert.equal(result.error, "database unavailable");
  assert.deepEqual(result.attempts, []);
});

test("source processing trace maps saved field evidence back to its source", () => {
  const attempts = attachEvidenceFieldMappings([{
    id: "attempt_1",
    sourceId: "source_1",
    url: "https://example.com",
    fieldMappings: []
  }], [{
    fieldKey: "ceo",
    fieldLabel: "CEO",
    sources: [{ sourceId: "source_1", sourcePath: "https://example.com" }]
  }]);

  assert.deepEqual(attempts[0].fieldMappings, [{ field: "ceo", label: "CEO" }]);
});
