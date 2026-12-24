"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createEntryApprovalCommand } = require("../entry/entry-approval-command.js");

test("approval blocks a financing radar draft after its publication window", async () => {
  const audits = [];
  const draft = {
    id: "draft_old",
    title: "旧融资公司",
    type: "公司",
    qualityProfile: "financing_radar",
    createdAt: "2026-08-01T00:00:00.000Z"
  };
  const command = createEntryApprovalCommand({
    canUseDraftApprovalRepository: () => false,
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    wikiRepository: () => ({ findDraftById: () => draft }),
    hasNoEvidence: () => {
      throw new Error("freshness must run before evidence and generation work");
    },
    applyAutoFixDraftRecords: () => ({ changed: false }),
    appendAutoFixAudit: async () => {},
    getDraftPublicationFreshnessConfig: () => ({ financingRadarPublicationMaxAgeDays: 7 }),
    now: () => "2026-08-14T00:00:00.000Z",
    pipeline: {}
  });

  const result = await command.approveDraftInState({ drafts: [draft] }, {
    draftId: draft.id,
    autoApproved: true
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /失去时效价值/);
  assert.equal(result.publicationFreshness.expired, true);
  assert.equal(audits[0].type, "draft.approve.expired");
});
