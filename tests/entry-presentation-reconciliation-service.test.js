"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createEntryPresentationReconciliationService
} = require("../report/pptx/entry-presentation-reconciliation-service.js");

test("presentation reconciliation enqueues only missing AI and medical reports", async () => {
  const ensured = [];
  const service = createEntryPresentationReconciliationService({
    repository: {
      readEntryPresentationCandidates: async () => [
        { id: "ai", type: "速递", status: "已发布", renderMode: "markdown", title: "AI 周报" },
        { id: "medical", type: "速递", status: "已发布", renderMode: "markdown", title: "医疗月报" },
        { id: "energy", type: "速递", status: "已发布", renderMode: "markdown", title: "新能源周报" }
      ]
    },
    jobService: {
      ensurePresentation: async (entryId) => {
        ensured.push(entryId);
        return entryId === "ai" ? { ok: true, accepted: true } : { ok: true, ready: true };
      }
    }
  });

  const result = await service.reconcile();

  assert.deepEqual(ensured, ["ai", "medical"]);
  assert.equal(result.queued, 1);
  assert.equal(result.ready, 1);
});
