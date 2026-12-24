"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createStaleDraftArchivalService
} = require("../entry/stale-draft-archival-service.js");

test("stale draft archival preserves content and records an audit", async () => {
  const writes = [];
  const audits = [];
  const service = createStaleDraftArchivalService({
    readDraftArchivalCandidates: async () => [{
      id: "draft_old",
      title: "过期行业报告",
      type: "行业",
      createdAt: "2026-08-01T00:00:00.000Z",
      summary: "保留的正文",
      sourceIds: ["source_1"],
      draftRevision: "revision_old"
    }, {
      id: "draft_fresh",
      title: "新草稿",
      createdAt: "2026-08-12T00:00:00.000Z"
    }],
    archiveDraftRecord: async (request) => {
      writes.push(request);
      return { ok: true, draft: {
        id: "draft_old",
        title: "过期行业报告",
        type: "行业",
        createdAt: "2026-08-01T00:00:00.000Z",
        summary: "保留的正文",
        sourceIds: ["source_1"],
        lifecycleStatus: "已归档",
        archivedAt: request.archivedAt,
        archiveReason: request.archiveReason,
        ...request.patch
      } };
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    now: () => "2026-08-14T00:00:00.000Z"
  });

  const result = await service.archiveExpiredDrafts({ maxAgeDays: 7 });

  assert.deepEqual({
    scanned: result.scanned,
    archived: result.archived,
    retained: result.retained,
    failed: result.failed
  }, { scanned: 2, archived: 1, retained: 1, failed: 0 });
  assert.equal(writes[0].draftId, "draft_old");
  assert.equal(writes[0].expectedDraftRevision, "revision_old");
  assert.equal(writes[0].archiveReason, "draft-review-retention-expired");
  assert.equal(writes[0].patch.reviewRetention.maxAgeDays, 7);
  assert.equal(audits[0].type, "draft.review_retention.expired");
});

test("stale draft archival fails closed without persistence", async () => {
  const result = await createStaleDraftArchivalService().archiveExpiredDrafts();
  assert.equal(result.ok, false);
  assert.match(result.error, /写入能力不可用/);
});
