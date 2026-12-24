"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEntryRejectDraftStateAdapter
} = require("../storage/local/entry-reject-draft-state-adapter.js");

test("local draft removal persists an archive while hiding it from the response", async () => {
  const draft = { id: "draft_1", title: "旧草稿", sourceIds: ["source_1"] };
  let persisted = null;
  const service = createEntryRejectDraftStateAdapter({
    readState: async () => ({
      drafts: [draft],
      sources: [{ id: "source_1", title: "来源", verified: "待审核" }],
      pipeline: [{ id: "pipeline_1", title: "来源", status: "处理中" }]
    }),
    writeState: async (state) => { persisted = state; }
  });

  const result = await service.rejectDraft({ draftId: "draft_1" });

  assert.equal(result.ok, true);
  assert.equal(persisted.drafts[0].lifecycleStatus, "已归档");
  assert.equal(persisted.drafts[0].archiveReason, "manual-review-dismissed");
  assert.equal(result.state.drafts.length, 0);
  assert.equal(persisted.sources[0].verified, "草稿已归档");
});
